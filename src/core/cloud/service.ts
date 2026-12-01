/**
 * Cloudflare R2 云端音频转存服务（纯 TS，平台无关）。
 *
 * 负责：
 * - L2 查找：按 songId / alias 查本地 SQLite 镜像，零 RTT 本地生成预签名播放链接
 * - 异步转存：通过四道闸门校验后入持久化上传队列，后台串行调用原生流式 PUT
 * - 索引同步：本地写入立即生效，远端 meta/v1/catalog.json 防抖 10 秒合并同步（ETag If-Match）
 */
import type { CloudStats, Library } from '../data/library';
import { getPlatform } from '../platform';
import type { Quality } from '../types/music';
import {
  audioObjectKey,
  syncCatalog,
  type CatalogSyncStore,
  type CloudQuality,
  type SyncResult,
} from './catalog';
import {
  evaluateArchiveCandidate,
  isArchivableQuality,
  MAX_UPLOAD_ATTEMPTS,
  mimeForAudio,
  MIN_AUDIO_BYTES,
  retryDelayMs,
  shouldUpgradeQuality,
} from './policy';
import { isValidR2Config, R2Client, type R2Config } from './r2-client';

export type CloudArchiveConfig = R2Config & {
  enabled: boolean;
  /** true 时允许在移动网络下自动上传；默认 false（仅 Wi-Fi / 不计费网络） */
  allowCellular: boolean;
};

export type CachedTrackInfo = {
  cached: boolean;
  size: number;
  mime?: string | null;
};

/** 平台侧提供的原生缓存读取与流式上传能力（Android 由 radioport-player 实现） */
export type CacheUploader = {
  getCachedInfo(cacheKey: string): Promise<CachedTrackInfo>;
  uploadCached(cacheKey: string, putUrl: string, headers: Record<string, string>): Promise<void>;
  isUnmeteredNetwork(): Promise<boolean>;
};

export type CloudLookupHit = {
  url: string;
  canonicalId: string;
  quality: CloudQuality;
  mime: string;
  size: number;
  durationMs: number;
};

export type ArchiveRequest = {
  /** 正在播放的歌单曲目 ID */
  songId: string;
  /** 实际音频来源的歌曲 ID（未换源时等于 songId） */
  canonicalId: string;
  /** Media3 缓存 key */
  cacheKey: string;
  quality: Quality;
  url?: string;
  actualDurationMs: number;
  expectedIntervalMs: number;
  listenedMs: number;
  completedNaturally: boolean;
};

export type ArchiveEnqueueResult =
  | { enqueued: true; upgrade: boolean }
  | { enqueued: false; reason: string };

export type CloudServiceDeps = {
  library: () => Library;
  getConfig: () => CloudArchiveConfig;
  uploader: CacheUploader;
  onChange?: () => void;
  now?: () => number;
  syncDebounceMs?: number;
};

const DEFAULT_SYNC_DEBOUNCE_MS = 10_000;
const META_ETAG = 'catalog_etag';
const META_DIRTY = 'catalog_dirty';
const META_LAST_SYNC = 'last_sync_at';

const errorMessage = (e: unknown) => (e instanceof Error ? e.message : String(e));

export class CloudArchiveService {
  private readonly now: () => number;
  private readonly syncDebounceMs: number;
  private drainPromise: Promise<void> | null = null;
  private syncInFlight: Promise<SyncResult> | null = null;
  private syncTimer: unknown = null;
  private retryTimer: unknown = null;

  constructor(private readonly deps: CloudServiceDeps) {
    this.now = deps.now ?? Date.now;
    this.syncDebounceMs = deps.syncDebounceMs ?? DEFAULT_SYNC_DEBOUNCE_MS;
  }

  private client(override?: R2Config): R2Client | null {
    const cfg = override ?? this.deps.getConfig();
    if (!override && !this.deps.getConfig().enabled) return null;
    if (!isValidR2Config(cfg)) return null;
    return new R2Client(cfg, () => new Date(this.now()));
  }

  isActive(): boolean {
    const cfg = this.deps.getConfig();
    return cfg.enabled && isValidR2Config(cfg);
  }

  /** 启动时恢复中断的上传任务，并触发一次后台同步与队列消费 */
  start(): void {
    try {
      this.deps.library().uploadResetUploading();
    } catch (e) {
      getPlatform().log('warn', '重置上传队列状态失败', e);
    }
    if (!this.isActive()) return;
    void this.syncNow().catch((e) => getPlatform().log('warn', '启动同步云端索引失败', e));
    void this.drainQueue();
  }

  /** L2 查表：只读本地 SQLite + 本地 SigV4 预签名，零网络 RTT */
  lookup(songId: string): CloudLookupHit | null {
    const c = this.client();
    if (!c) return null;
    const hit = this.deps.library().cloudResolve(songId);
    if (!hit) return null;
    return {
      url: c.presignGet(audioObjectKey(hit.canonicalId)),
      canonicalId: hit.canonicalId,
      quality: hit.entry.quality,
      mime: hit.entry.mime,
      size: hit.entry.size,
      durationMs: hit.entry.durationMs,
    };
  }

  /** 播放 R2 链接返回 404 时清理失效本地索引，让播放回退到第三方音源 */
  handlePlaybackNotFound(songId: string): void {
    const lib = this.deps.library();
    const hit = lib.cloudResolve(songId);
    if (!hit) return;
    lib.cloudRemoveObject(hit.canonicalId, this.now());
    this.notify();
    this.scheduleSync();
  }

  /** 校验是否满足转存条件；已存在同音质实体时仅补别名不重复上传 */
  async considerArchive(req: ArchiveRequest): Promise<ArchiveEnqueueResult> {
    if (!this.isActive()) return { enqueued: false, reason: 'disabled' };
    if (!isArchivableQuality(req.quality)) return { enqueued: false, reason: 'quality-exceeds-cap' };

    const lib = this.deps.library();
    const existing = lib.cloudGetObject(req.canonicalId);
    if (existing && !shouldUpgradeQuality(existing.quality, req.quality)) {
      // 音频本体已在云端：若本次是换源，补一条 songId -> canonicalId 别名即可
      if (req.songId !== req.canonicalId) {
        const resolved = lib.cloudResolve(req.songId);
        if (!resolved || resolved.canonicalId !== req.canonicalId) {
          lib.cloudPutAlias(req.songId, req.canonicalId, this.now());
          this.notify();
          this.scheduleSync();
        }
      }
      return { enqueued: false, reason: 'already-archived' };
    }

    const info = await this.deps.uploader.getCachedInfo(req.cacheKey).catch(() => ({ cached: false, size: 0, mime: null }));
    if (!info.cached) return { enqueued: false, reason: 'not-cached' };

    const decision = evaluateArchiveCandidate({
      enabled: true,
      quality: req.quality,
      existingQuality: existing?.quality ?? null,
      sizeBytes: info.size,
      actualDurationMs: req.actualDurationMs,
      expectedIntervalMs: req.expectedIntervalMs,
      listenedMs: req.listenedMs,
      completedNaturally: req.completedNaturally,
      inPlaylist: lib.isSongInAnyPlaylist(req.songId),
    });
    if (!decision.ok) return { enqueued: false, reason: decision.reason };

    lib.uploadEnqueue({
      canonicalId: req.canonicalId,
      songId: req.songId,
      cacheKey: req.cacheKey,
      quality: req.quality,
      mime: mimeForAudio(info.mime, req.url),
      size: info.size,
      durationMs: Math.max(0, Math.round(req.actualDurationMs)),
    });
    this.notify();
    void this.drainQueue();
    return { enqueued: true, upgrade: decision.upgrade };
  }

  /** 后台串行消费上传队列（并发 = 1）；已有消费任务在跑时复用同一个 Promise */
  drainQueue(): Promise<void> {
    if (this.drainPromise) return this.drainPromise;
    const task = this.runDrain().finally(() => {
      this.drainPromise = null;
    });
    this.drainPromise = task;
    return task;
  }

  private async runDrain(): Promise<void> {
    while (this.isActive()) {
      const cfg = this.deps.getConfig();
      if (!cfg.allowCellular) {
        const unmetered = await this.deps.uploader.isUnmeteredNetwork().catch(() => false);
        if (!unmetered) break;
      }
      const lib = this.deps.library();
      const task = lib.uploadNextDue(this.now());
      if (!task) {
        this.scheduleNextRetry();
        break;
      }

      const info = await this.deps.uploader.getCachedInfo(task.cacheKey).catch(() => ({ cached: false, size: 0, mime: null }));
      const size = info.size || task.size;
      if (!info.cached || size < MIN_AUDIO_BYTES) {
        // 已被本地 LRU 淘汰或文件无效，直接丢弃，下次重播再入队
        lib.uploadDelete(task.canonicalId);
        this.notify();
        continue;
      }

      const c = this.client();
      if (!c) break;

      lib.uploadMarkUploading(task.canonicalId);
      this.notify();

      try {
        const mime = mimeForAudio(info.mime ?? task.mime);
        const put = c.presignPut(audioObjectKey(task.canonicalId), mime);
        await this.deps.uploader.uploadCached(task.cacheKey, put.url, put.headers);

        const uploadedAt = this.now();
        lib.cloudPutObject(task.canonicalId, {
          quality: task.quality,
          mime,
          size,
          durationMs: task.durationMs,
          uploadedAt,
        });
        if (task.songId !== task.canonicalId) {
          lib.cloudPutAlias(task.songId, task.canonicalId, uploadedAt);
        }
        lib.uploadDelete(task.canonicalId);
        this.notify();
        this.scheduleSync();
      } catch (e) {
        const msg = errorMessage(e);
        const attempts = task.attempts + 1;
        getPlatform().log('warn', 'R2 上传失败', task.canonicalId, `第 ${attempts} 次`, msg);
        if (attempts >= MAX_UPLOAD_ATTEMPTS) {
          lib.uploadMarkFailed(task.canonicalId, attempts, msg);
        } else {
          lib.uploadMarkRetry(task.canonicalId, attempts, this.now() + retryDelayMs(attempts), msg);
          this.scheduleNextRetry();
        }
        this.notify();
        break;
      }
    }
  }

  async syncNow(): Promise<SyncResult> {
    this.clearSyncTimer();
    if (this.syncInFlight) return this.syncInFlight;
    const c = this.client();
    if (!c) throw new Error('云端转存未启用或配置不完整');

    const lib = this.deps.library();
    const store: CatalogSyncStore = {
      exportCatalog: () => lib.cloudExportCatalog(),
      applyCatalog: (doc) => lib.cloudApplyCatalog(doc),
      getEtag: () => lib.cloudMetaGet(META_ETAG),
      setEtag: (etag) => lib.cloudMetaSet(META_ETAG, etag),
      isDirty: () => lib.cloudMetaGet(META_DIRTY) === '1',
      setDirty: (dirty) => lib.cloudMetaSet(META_DIRTY, dirty ? '1' : null),
    };

    const task = syncCatalog(c, store, this.now)
      .then((res) => {
        lib.cloudMetaSet(META_LAST_SYNC, String(this.now()));
        this.notify();
        return res;
      })
      .finally(() => {
        this.syncInFlight = null;
      });
    this.syncInFlight = task;
    return task;
  }

  /**
   * 距上次成功同步超过 minIntervalMs 才同步（切回前台时用，免得来回切 App 时频繁请求）。
   * 没启用或还没到间隔时返回 null。
   */
  async syncIfStale(minIntervalMs: number): Promise<SyncResult | null> {
    if (!this.isActive()) return null;
    const last = Number(this.deps.library().cloudMetaGet(META_LAST_SYNC));
    if (Number.isFinite(last) && last > 0 && this.now() - last < minIntervalMs) return null;
    return this.syncNow();
  }

  async testConnection(configOverride?: R2Config): Promise<void> {
    const c = this.client(configOverride);
    if (!c) throw new Error('请填写完整的 Account ID、Bucket 和密钥');
    await c.testConnection();
  }

  retryFailed(): number {
    const n = this.deps.library().uploadRetryAllFailed();
    if (n > 0) {
      this.notify();
      void this.drainQueue();
    }
    return n;
  }

  stats(): CloudStats & { lastSyncAt: number | null } {
    const lib = this.deps.library();
    const raw = lib.cloudMetaGet(META_LAST_SYNC);
    const parsed = raw ? Number(raw) : NaN;
    return {
      ...lib.cloudStats(),
      lastSyncAt: Number.isFinite(parsed) && parsed > 0 ? parsed : null,
    };
  }

  dispose(): void {
    this.clearSyncTimer();
    this.clearRetryTimer();
  }

  private scheduleSync(): void {
    if (!this.isActive()) return;
    this.clearSyncTimer();
    this.syncTimer = getPlatform().timer.setTimeout(() => {
      this.syncTimer = null;
      void this.syncNow().catch((e) => getPlatform().log('warn', '防抖同步云端索引失败', e));
    }, this.syncDebounceMs);
  }

  private scheduleNextRetry(): void {
    this.clearRetryTimer();
    const next = this.deps.library().uploadNextRetryTime();
    if (!next) return;
    const delay = Math.max(1000, next - this.now());
    this.retryTimer = getPlatform().timer.setTimeout(() => {
      this.retryTimer = null;
      void this.drainQueue();
    }, delay);
  }

  private clearSyncTimer(): void {
    if (this.syncTimer !== null) {
      getPlatform().timer.clearTimeout(this.syncTimer);
      this.syncTimer = null;
    }
  }

  private clearRetryTimer(): void {
    if (this.retryTimer !== null) {
      getPlatform().timer.clearTimeout(this.retryTimer);
      this.retryTimer = null;
    }
  }

  private notify(): void {
    this.deps.onChange?.();
  }
}
