/**
 * 云端转存（Cloudflare R2）的界面状态与运行时桥接。
 *
 * 配置存在 MMKV（`cloud.r2`），索引与上传队列存在 SQLite（见 core/data/library.ts v2）。
 * 核心签名、同步、队列策略全在 src/core/cloud/，这里只负责状态订阅和接入 engine / library。
 */
import { create } from 'zustand';

import {
  CloudArchiveService,
  isValidR2Config,
  normalizeR2Config,
  type ArchiveEnqueueResult,
  type ArchiveRequest,
  type CloudArchiveConfig,
  type CloudLookupHit,
  type R2Config,
  type SyncResult,
} from '@/core/cloud';
import type { CloudStats } from '@/core/data/library';
import { getPlatform } from '@/core/platform';
import { ensurePlatform } from '@/platform';
import { engine } from '@/player/engine';

import { library } from './services';

const CONFIG_KEY = 'cloud.r2';

export const DEFAULT_CLOUD_CONFIG: CloudArchiveConfig = {
  enabled: false,
  accountId: '',
  bucket: '',
  accessKeyId: '',
  secretAccessKey: '',
  allowCellular: false,
};

export type CloudStatsState = CloudStats & { lastSyncAt: number | null };

const EMPTY_STATS: CloudStatsState = {
  objectCount: 0,
  totalBytes: 0,
  pendingCount: 0,
  failedCount: 0,
  lastSyncAt: null,
};

export function parseCloudConfig(raw: string | undefined): CloudArchiveConfig {
  let v: Record<string, unknown> = {};
  try {
    const parsed: unknown = JSON.parse(raw ?? '{}');
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) v = parsed as Record<string, unknown>;
  } catch {
    // 配置损坏时回落默认值
  }
  const base = normalizeR2Config({
    accountId: typeof v.accountId === 'string' ? v.accountId : '',
    bucket: typeof v.bucket === 'string' ? v.bucket : '',
    accessKeyId: typeof v.accessKeyId === 'string' ? v.accessKeyId : '',
    secretAccessKey: typeof v.secretAccessKey === 'string' ? v.secretAccessKey : '',
    endpoint: typeof v.endpoint === 'string' ? v.endpoint : undefined,
  });
  return {
    ...base,
    enabled: typeof v.enabled === 'boolean' ? v.enabled : false,
    allowCellular: typeof v.allowCellular === 'boolean' ? v.allowCellular : false,
  };
}

function readConfig(): CloudArchiveConfig {
  try {
    ensurePlatform();
    return parseCloudConfig(getPlatform().storage.get(CONFIG_KEY));
  } catch {
    return DEFAULT_CLOUD_CONFIG;
  }
}

function writeConfig(cfg: CloudArchiveConfig): void {
  ensurePlatform();
  getPlatform().storage.set(CONFIG_KEY, JSON.stringify(cfg));
}

type CloudStore = {
  config: CloudArchiveConfig;
  stats: CloudStatsState;
  syncing: boolean;
  testing: boolean;
  lastError: string | null;
  updateConfig(patch: Partial<CloudArchiveConfig>): void;
  refreshStats(): void;
  testConnection(override?: R2Config): Promise<{ ok: true } | { ok: false; error: string }>;
  syncNow(): Promise<{ ok: true; status: SyncResult['status']; count: number } | { ok: false; error: string }>;
  retryFailed(): number;
  clearConfig(): void;
};

let svc: CloudArchiveService | null = null;

function service(): CloudArchiveService {
  ensurePlatform();
  svc ??= new CloudArchiveService({
    library,
    getConfig: () => useCloud.getState().config,
    uploader: {
      getCachedInfo: (key) => engine.getCachedInfo(key),
      uploadCached: (key, putUrl, headers) => engine.uploadCached(key, putUrl, headers),
      isUnmeteredNetwork: () => engine.isUnmeteredNetwork(),
    },
    onChange: () => {
      try {
        useCloud.getState().refreshStats();
      } catch {
        // 测试或未初始化时忽略
      }
    },
  });
  return svc;
}

const errorMessage = (e: unknown) => (e instanceof Error ? e.message : String(e));

export const useCloud = create<CloudStore>((set, get) => ({
  config: readConfig(),
  stats: EMPTY_STATS,
  syncing: false,
  testing: false,
  lastError: null,

  updateConfig(patch) {
    const before = get().config;
    const next: CloudArchiveConfig = {
      ...before,
      ...patch,
      ...normalizeR2Config({
        accountId: patch.accountId ?? before.accountId,
        bucket: patch.bucket ?? before.bucket,
        accessKeyId: patch.accessKeyId ?? before.accessKeyId,
        secretAccessKey: patch.secretAccessKey ?? before.secretAccessKey,
        endpoint: patch.endpoint ?? before.endpoint,
      }),
    };
    writeConfig(next);
    set({ config: next, lastError: null });
    if (next.enabled && isValidR2Config(next)) {
      if (!before.enabled) void get().syncNow();
      void service().drainQueue();
    }
  },

  refreshStats() {
    try {
      set({ stats: service().stats() });
    } catch {
      // 库未准备好时保持旧值
    }
  },

  async testConnection(override) {
    set({ testing: true, lastError: null });
    try {
      await service().testConnection(override);
      set({ testing: false });
      return { ok: true };
    } catch (e) {
      const error = errorMessage(e);
      set({ testing: false, lastError: error });
      return { ok: false, error };
    }
  },

  async syncNow() {
    set({ syncing: true, lastError: null });
    try {
      const res = await service().syncNow();
      set({ syncing: false, stats: service().stats() });
      return { ok: true, status: res.status, count: res.objectCount };
    } catch (e) {
      const error = errorMessage(e);
      set({ syncing: false, lastError: error });
      return { ok: false, error };
    }
  },

  retryFailed() {
    return service().retryFailed();
  },

  clearConfig() {
    writeConfig(DEFAULT_CLOUD_CONFIG);
    set({ config: DEFAULT_CLOUD_CONFIG, lastError: null });
  },
}));

/** App 启动时调用一次：恢复未完成任务、后台同步索引、消费队列 */
export function initCloud(): void {
  const s = service();
  s.start();
  useCloud.getState().refreshStats();
}

/** 播放解析 L2：本地 SQLite 查表 + 本地预签名（零网络 RTT），出错不阻断播放 */
export function lookupCloudTrack(songId: string): CloudLookupHit | null {
  try {
    return service().lookup(songId);
  } catch (e) {
    getPlatform().log('warn', '查询云端索引失败', e);
    return null;
  }
}

/** 播放 R2 返回 404 时移除失效本地索引 */
export function notifyCloudNotFound(songId: string): void {
  try {
    service().handlePlaybackNotFound(songId);
  } catch (e) {
    getPlatform().log('warn', '清理失效云端索引失败', e);
  }
}

/** 播放完成或整首缓存完成后尝试入队转存 */
export async function considerCloudArchive(req: ArchiveRequest): Promise<ArchiveEnqueueResult> {
  try {
    return await service().considerArchive(req);
  } catch (e) {
    getPlatform().log('warn', '检查云端转存失败', e);
    return { enqueued: false, reason: 'error' };
  }
}

/** 切回前台时同步索引的最小间隔：另一台手机刚传的歌，切回来就能直接从云端播 */
export const FOREGROUND_SYNC_INTERVAL_MS = 5 * 60_000;

/** App 切回前台：拉一次其他手机的新索引（有间隔限制），并唤醒上传队列（可能刚连上 Wi-Fi） */
export function onCloudForeground(): void {
  const s = service();
  void s
    .syncIfStale(FOREGROUND_SYNC_INTERVAL_MS)
    .then((res) => {
      if (res) useCloud.getState().refreshStats();
    })
    .catch((e) => getPlatform().log('warn', '切回前台同步云端索引失败', e));
  void s.drainQueue().catch((e) => getPlatform().log('warn', '消费云端上传队列失败', e));
}
