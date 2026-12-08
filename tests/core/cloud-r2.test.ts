/**
 * Cloudflare R2 转存全链路集成测试：
 * - 使用真实的 Node 本地 HTTP Mock S3/R2 服务验证 HEAD / GET / PUT / DELETE、ETag If-None-Match (304)、If-Match (412) 与预签名 URL
 * - 使用真实的 SQLite（node:sqlite + Migration v2）验证 CloudArchiveService、队列、退避、升级、LRU 淘汰与多端合并同步
 */
import http from 'node:http';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from '@jest/globals';

import {
  audioObjectKey,
  CATALOG_KEY,
  CloudArchiveService,
  emptyCatalog,
  evaluateArchiveCandidate,
  isTrialClip,
  mergeCatalog,
  parseCatalog,
  R2Client,
  sha256Hex,
  type CacheUploader,
  type CloudArchiveConfig,
} from '@/core/cloud';
import { Library, migrate } from '@/core/data/library';
import { setPlatform } from '@/core/platform';

import { createNodePlatform } from '../support/node-platform';
import { memoryDriver } from '../support/node-sqlite';

type StoredObj = { body: Buffer; contentType: string; etag: string };

/** 本地极简 S3/R2 模拟服务端：支持桶检查、预签名校验、ETag 条件请求（304 / 412） */
class MockR2Server {
  readonly buckets = new Map<string, Map<string, StoredObj>>();
  private server: http.Server;
  endpoint = '';
  /** 注入下一次 PUT catalog.json 触发一次 412 冲突（用于测试并发重试） */
  injectConflictOnce: (() => void) | null = null;

  constructor() {
    this.server = http.createServer((req, res) => void this.handle(req, res));
  }

  async start(): Promise<void> {
    await new Promise<void>((resolve) => this.server.listen(0, '127.0.0.1', () => resolve()));
    const addr = this.server.address();
    if (!addr || typeof addr === 'string') throw new Error('无法监听端口');
    this.endpoint = `http://127.0.0.1:${addr.port}`;
  }

  async stop(): Promise<void> {
    await new Promise<void>((resolve) => this.server.close(() => resolve()));
  }

  reset(bucket = 'radioport-test'): void {
    this.buckets.clear();
    this.buckets.set(bucket, new Map());
    this.injectConflictOnce = null;
  }

  putRaw(bucket: string, key: string, body: Buffer | string, contentType = 'application/json'): string {
    const b = this.buckets.get(bucket);
    if (!b) throw new Error('bucket not found');
    const buf = typeof body === 'string' ? Buffer.from(body, 'utf8') : body;
    const etag = `"${sha256Hex(new Uint8Array(buf)).slice(0, 16)}"`;
    b.set(key, { body: buf, contentType, etag });
    return etag;
  }

  private async handle(req: http.IncomingMessage, res: http.ServerResponse): Promise<void> {
    const url = new URL(req.url ?? '/', this.endpoint);
    const hasAuth = !!req.headers.authorization || url.searchParams.has('X-Amz-Signature');
    if (!hasAuth) {
      res.writeHead(403).end('Forbidden');
      return;
    }

    const parts = url.pathname.replace(/^\/+/, '').split('/');
    const bucketName = decodeURIComponent(parts[0] ?? '');
    const key = parts.slice(1).map(decodeURIComponent).join('/');
    const bucket = this.buckets.get(bucketName);
    if (!bucket) {
      res.writeHead(404).end('NoSuchBucket');
      return;
    }

    if (!key && req.method === 'HEAD') {
      res.writeHead(200).end();
      return;
    }

    if (req.method === 'HEAD') {
      const obj = bucket.get(key);
      if (!obj) {
        res.writeHead(404).end();
        return;
      }
      res.writeHead(200, { 'content-length': String(obj.body.length), 'content-type': obj.contentType, etag: obj.etag }).end();
      return;
    }

    if (req.method === 'GET') {
      const obj = bucket.get(key);
      if (!obj) {
        res.writeHead(404).end('NoSuchKey');
        return;
      }
      if (req.headers['if-none-match'] === obj.etag) {
        res.writeHead(304, { etag: obj.etag }).end();
        return;
      }
      res.writeHead(200, { 'content-type': obj.contentType, 'content-length': String(obj.body.length), etag: obj.etag }).end(obj.body);
      return;
    }

    if (req.method === 'PUT') {
      const chunks: Buffer[] = [];
      for await (const chunk of req) chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
      const body = Buffer.concat(chunks);

      if (key === CATALOG_KEY && this.injectConflictOnce) {
        const fn = this.injectConflictOnce;
        this.injectConflictOnce = null;
        fn();
      }

      const existing = bucket.get(key);
      const ifMatch = req.headers['if-match'];
      if (ifMatch && (!existing || existing.etag !== ifMatch)) {
        res.writeHead(412).end('PreconditionFailed');
        return;
      }

      const ct = typeof req.headers['content-type'] === 'string' ? req.headers['content-type'] : 'application/octet-stream';
      const etag = this.putRaw(bucketName, key, body, ct);
      res.writeHead(200, { etag }).end();
      return;
    }

    if (req.method === 'DELETE') {
      bucket.delete(key);
      res.writeHead(204).end();
      return;
    }

    res.writeHead(405).end();
  }
}

describe('策略校验（试听识别、可转存音质与入队门槛）', () => {
  it('准确识别 30s / 60s 试听片段，不误伤本身就短的纯音乐间奏', () => {
    expect(isTrialClip(30_000, 220_000)).toBe(true);
    expect(isTrialClip(60_000, 240_000)).toBe(true);
    expect(isTrialClip(75_000, 240_000)).toBe(true); // 4 分钟歌只给 75 秒
    expect(isTrialClip(218_000, 220_000)).toBe(false);
    expect(isTrialClip(45_000, 50_000)).toBe(false); // 原曲就 50 秒，不能误判
    expect(isTrialClip(30_000, 0)).toBe(false); // 无预期时长不误判
  });

  it('能拿到的音质都转存，拒绝过小文件、试听片段和未听满 20 秒的临时曲目', () => {
    const base = {
      enabled: true,
      quality: '320k' as const,
      existingQuality: null,
      sizeBytes: 8_000_000,
      actualDurationMs: 210_000,
      expectedIntervalMs: 212_000,
      listenedMs: 25_000,
      completedNaturally: false,
      inPlaylist: false,
    };
    expect(evaluateArchiveCandidate(base)).toEqual({ ok: true, upgrade: false });
    // 无损、空间音频、Hi-Res 也能存
    expect(evaluateArchiveCandidate({ ...base, quality: 'flac' })).toEqual({ ok: true, upgrade: false });
    expect(evaluateArchiveCandidate({ ...base, quality: 'flac24bit' })).toEqual({ ok: true, upgrade: false });
    expect(evaluateArchiveCandidate({ ...base, quality: 'spatial' })).toEqual({ ok: true, upgrade: false });
    expect(evaluateArchiveCandidate({ ...base, quality: 'hires' })).toEqual({ ok: true, upgrade: false });
    expect(evaluateArchiveCandidate({ ...base, quality: 'master' })).toEqual({ ok: true, upgrade: false });
    expect(evaluateArchiveCandidate({ ...base, quality: 'atmos' })).toEqual({ ok: true, upgrade: false });
    expect(evaluateArchiveCandidate({ ...base, quality: '192k' })).toEqual({ ok: true, upgrade: false });
    expect(evaluateArchiveCandidate({ ...base, sizeBytes: 50_000 })).toEqual({ ok: false, reason: 'too-small' });
    expect(evaluateArchiveCandidate({ ...base, actualDurationMs: 30_000 })).toEqual({ ok: false, reason: 'trial-clip' });
    expect(evaluateArchiveCandidate({ ...base, listenedMs: 5_000 })).toEqual({ ok: false, reason: 'insufficient-listen' });
    // 在歌单里或自然播完，不受 20 秒限制
    expect(evaluateArchiveCandidate({ ...base, listenedMs: 3_000, inPlaylist: true })).toEqual({ ok: true, upgrade: false });
    expect(evaluateArchiveCandidate({ ...base, listenedMs: 3_000, completedNaturally: true })).toEqual({ ok: true, upgrade: false });
    // 音质变高才升级：128k → 320k、320k → flac、flac → master 允许；同级、更低跳过
    expect(evaluateArchiveCandidate({ ...base, existingQuality: '128k', quality: '320k' })).toEqual({ ok: true, upgrade: true });
    expect(evaluateArchiveCandidate({ ...base, existingQuality: '320k', quality: 'flac' })).toEqual({ ok: true, upgrade: true });
    expect(evaluateArchiveCandidate({ ...base, existingQuality: 'flac', quality: 'master' })).toEqual({ ok: true, upgrade: true });
    expect(evaluateArchiveCandidate({ ...base, existingQuality: 'master', quality: 'flac' })).toEqual({ ok: false, reason: 'already-archived' });
    expect(evaluateArchiveCandidate({ ...base, existingQuality: 'flac', quality: '320k' })).toEqual({ ok: false, reason: 'already-archived' });
    expect(evaluateArchiveCandidate({ ...base, existingQuality: '320k', quality: '320k' })).toEqual({ ok: false, reason: 'already-archived' });
  });
});

describe('catalog LWW 合并与墓碑', () => {
  it('合并多端变更、尊重墓碑并清理悬空别名', () => {
    const local = {
      ...emptyCatalog(1000),
      objects: {
        a: { quality: '128k' as const, mime: 'audio/mpeg', size: 3_000_000, durationMs: 200_000, uploadedAt: 100 },
        b: { quality: '320k' as const, mime: 'audio/mpeg', size: 8_000_000, durationMs: 200_000, uploadedAt: 200 },
      },
      alias: {
        old_b: { target: 'b', updatedAt: 210 },
      },
      tombstones: {},
    };
    const remote = {
      ...emptyCatalog(2000),
      objects: {
        a: { quality: '320k' as const, mime: 'audio/mpeg', size: 8_500_000, durationMs: 200_000, uploadedAt: 100 }, // 时间相同优先高音质
        c: { quality: '320k' as const, mime: 'audio/mpeg', size: 7_000_000, durationMs: 180_000, uploadedAt: 300 },
      },
      alias: {},
      tombstones: { b: 250 }, // 远端删掉了 b
    };
    const merged = mergeCatalog(local, remote, 3000);
    expect(merged.objects.a?.quality).toBe('320k');
    expect(merged.objects.b).toBeUndefined();
    expect(merged.alias.old_b).toBeUndefined(); // b 被删，悬空别名随之清理
    expect(merged.objects.c?.size).toBe(7_000_000);
    expect(merged.tombstones.b).toBe(250);
  });

  it('parseCatalog 宽容过滤损坏条目', () => {
    const doc = parseCatalog({
      version: 1,
      updatedAt: 500,
      objects: {
        good: { quality: '320k', mime: 'audio/mpeg', size: 1_000_000, durationMs: 100_000, uploadedAt: 500 },
        lossless: { quality: 'flac', mime: 'audio/flac', size: 30_000_000, durationMs: 100_000, uploadedAt: 500 },
        badQuality: { quality: '999k', mime: 'audio/mpeg', size: 1_000_000, durationMs: 100_000, uploadedAt: 500 },
        badSize: { quality: '320k', mime: 'audio/mpeg', size: -1, durationMs: 100_000, uploadedAt: 500 },
      },
      alias: { a1: 'good', bad: 123 },
    });
    expect(Object.keys(doc.objects)).toEqual(['good', 'lossless']);
    expect(doc.alias.a1).toEqual({ target: 'good', updatedAt: 500 });
  });
});

describe('CloudArchiveService + Mock R2 端到端流程', () => {
  const server = new MockR2Server();

  beforeAll(async () => {
    await server.start();
  });

  afterAll(async () => {
    await server.stop();
  });

  let nowMs = 1_700_000_000_000;
  const disposers: (() => void)[] = [];

  beforeEach(() => {
    server.reset('radioport-test');
    nowMs = 1_700_000_000_000;
    setPlatform(createNodePlatform());
  });

  afterEach(() => {
    while (disposers.length) disposers.pop()?.();
  });

  function makeDevice(overrides: Partial<CloudArchiveConfig> = {}) {
    const db = memoryDriver();
    migrate(db);
    const lib = new Library(db, () => nowMs);
    const cfg: CloudArchiveConfig = {
      enabled: true,
      allowCellular: false,
      accountId: 'testacc',
      bucket: 'radioport-test',
      accessKeyId: 'testkey',
      secretAccessKey: 'testsecret',
      endpoint: server.endpoint,
      ...overrides,
    };

    const localCache = new Map<string, { bytes: Buffer; mime: string }>();
    let unmetered = true;
    let failNextUpload: Error | null = null;

    const uploader: CacheUploader = {
      getCachedInfo: async (key) => {
        const hit = localCache.get(key);
        return hit ? { cached: true, size: hit.bytes.length, mime: hit.mime } : { cached: false, size: 0, mime: null };
      },
      uploadCached: async (key, putUrl, headers) => {
        if (failNextUpload) {
          const e = failNextUpload;
          failNextUpload = null;
          throw e;
        }
        const hit = localCache.get(key);
        if (!hit) throw new Error('missing cache');
        const resp = await fetch(putUrl, { method: 'PUT', headers, body: new Uint8Array(hit.bytes) });
        if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
      },
      isUnmeteredNetwork: async () => unmetered,
    };

    const service = new CloudArchiveService({
      library: () => lib,
      getConfig: () => cfg,
      uploader,
      now: () => nowMs,
      syncDebounceMs: 60_000, // 测试中手动调 syncNow 控制时序
    });
    disposers.push(() => service.dispose());

    return {
      lib,
      cfg,
      localCache,
      service,
      setUnmetered: (v: boolean) => (unmetered = v),
      setFailNextUpload: (e: Error) => (failNextUpload = e),
    };
  }

  it('测试连接校验正常与异常桶名', async () => {
    const dev = makeDevice();
    await expect(dev.service.testConnection()).resolves.toBeUndefined();
    const badClient = new R2Client({ ...dev.cfg, bucket: 'non-existent' });
    await expect(badClient.testConnection()).rejects.toThrow('HTTP 404');
    dev.service.dispose();
  });

  it('完整闭环：转存上传 → L2 预签名拉流 → 换源去重别名 → 多端同步 + 412 冲突合并', async () => {
    const devA = makeDevice();
    const devB = makeDevice();

    const audioBytes = Buffer.alloc(300 * 1024, 0xab);
    devA.localCache.set('wy_1_320k', { bytes: audioBytes, mime: 'audio/mpeg' });

    // 设备 A 播放 wy_1（实际换源到 kw_9），满足条件入队并上传
    const enq = await devA.service.considerArchive({
      songId: 'wy_1',
      canonicalId: 'kw_9',
      cacheKey: 'wy_1_320k',
      quality: '320k',
      actualDurationMs: 210_000,
      expectedIntervalMs: 212_000,
      listenedMs: 25_000,
      completedNaturally: false,
    });
    expect(enq).toEqual({ enqueued: true, upgrade: false });
    await devA.service.drainQueue();

    // 验证 R2 桶里已经存在音频实体
    const stored = server.buckets.get('radioport-test')?.get(audioObjectKey('kw_9'));
    expect(stored?.body.length).toBe(audioBytes.length);
    expect(stored?.contentType).toBe('audio/mpeg');

    // 设备 A 立即可以 L2 命中 wy_1（经由 alias -> kw_9）并用预签名 URL 下载到原字节
    const hitA = devA.service.lookup('wy_1');
    expect(hitA?.canonicalId).toBe('kw_9');
    const fetched = await fetch(hitA!.url);
    expect(fetched.status).toBe(200);
    expect(Buffer.from(await fetched.arrayBuffer()).equals(audioBytes)).toBe(true);

    // 设备 A 推送索引
    const pushA = await devA.service.syncNow();
    expect(pushA).toMatchObject({ status: 'pushed', objectCount: 1 });

    // 设备 A 再次同步无改动应命中 304
    const noopA = await devA.service.syncNow();
    expect(noopA.status).toBe('up-to-date');

    // 设备 B 启动同步，拉下索引后立刻 L2 命中 wy_1，无需重新取链
    const pullB = await devB.service.syncNow();
    expect(pullB).toMatchObject({ status: 'pulled', objectCount: 1 });
    expect(devB.service.lookup('wy_1')?.canonicalId).toBe('kw_9');

    // 模拟 412 并发冲突：设备 B 本地新增 tx_2，但在 PUT 瞬间设备 A 抢先改了远端 catalog
    nowMs += 5000;
    devB.lib.cloudPutObject('tx_2', {
      quality: '320k',
      mime: 'audio/mp4',
      size: 5_000_000,
      durationMs: 190_000,
      uploadedAt: nowMs,
    });
    server.injectConflictOnce = () => {
      const current = JSON.parse(server.buckets.get('radioport-test')!.get(CATALOG_KEY)!.body.toString('utf8'));
      current.objects.kg_3 = { quality: '128k', mime: 'audio/mpeg', size: 3_000_000, durationMs: 180_000, uploadedAt: nowMs + 1 };
      server.putRaw('radioport-test', CATALOG_KEY, JSON.stringify(current));
    };

    const mergedB = await devB.service.syncNow();
    expect(mergedB).toMatchObject({ status: 'merged', objectCount: 3 });
    expect(devB.service.lookup('kw_9')).not.toBeNull();
    expect(devB.service.lookup('tx_2')).not.toBeNull();
    expect(devB.service.lookup('kg_3')).not.toBeNull();

    devA.service.dispose();
    devB.service.dispose();
  });

  it('切回前台的同步有间隔：5 分钟内不重复请求，过了间隔能拉到另一台手机的新上传', async () => {
    const devA = makeDevice();
    const devB = makeDevice();
    const FIVE_MIN = 5 * 60_000;

    // B 从没同步过：立即同步
    expect(await devB.service.syncIfStale(FIVE_MIN)).toMatchObject({ status: 'up-to-date' });

    // A 上传一首并推送索引
    devA.localCache.set('kw_7_320k', { bytes: Buffer.alloc(250 * 1024, 7), mime: 'audio/mpeg' });
    await devA.service.considerArchive({
      songId: 'kw_7',
      canonicalId: 'kw_7',
      cacheKey: 'kw_7_320k',
      quality: '320k',
      actualDurationMs: 200_000,
      expectedIntervalMs: 200_000,
      listenedMs: 30_000,
      completedNaturally: false,
    });
    await devA.service.drainQueue();
    await devA.service.syncNow();

    // 1 分钟后 B 切回前台：还在间隔内，不发请求，也就还看不到
    nowMs += 60_000;
    expect(await devB.service.syncIfStale(FIVE_MIN)).toBeNull();
    expect(devB.service.lookup('kw_7')).toBeNull();

    // 6 分钟后再切回前台：同步，直接命中 A 上传的那首
    nowMs += FIVE_MIN;
    expect(await devB.service.syncIfStale(FIVE_MIN)).toMatchObject({ status: 'pulled', objectCount: 1 });
    expect(devB.service.lookup('kw_7')?.canonicalId).toBe('kw_7');

    // 没启用时什么都不做
    devB.cfg.enabled = false;
    nowMs += FIVE_MIN * 2;
    expect(await devB.service.syncIfStale(FIVE_MIN)).toBeNull();
  });

  it('移动网络暂缓上传，切回 Wi-Fi 后自动续传；LRU 淘汰时优雅丢弃任务', async () => {
    const dev = makeDevice({ allowCellular: false });
    dev.setUnmetered(false);
    dev.localCache.set('kw_1_320k', { bytes: Buffer.alloc(250 * 1024, 1), mime: 'audio/mpeg' });
    dev.localCache.set('kw_2_320k', { bytes: Buffer.alloc(250 * 1024, 2), mime: 'audio/mpeg' });

    await dev.service.considerArchive({
      songId: 'kw_1',
      canonicalId: 'kw_1',
      cacheKey: 'kw_1_320k',
      quality: '320k',
      actualDurationMs: 200_000,
      expectedIntervalMs: 200_000,
      listenedMs: 30_000,
      completedNaturally: false,
    });
    await dev.service.considerArchive({
      songId: 'kw_2',
      canonicalId: 'kw_2',
      cacheKey: 'kw_2_320k',
      quality: '320k',
      actualDurationMs: 200_000,
      expectedIntervalMs: 200_000,
      listenedMs: 30_000,
      completedNaturally: false,
    });
    await dev.service.drainQueue();
    // 移动网络下只排队不上传
    expect(dev.service.stats()).toMatchObject({ objectCount: 0, pendingCount: 2 });

    // 等 Wi-Fi 期间 kw_1 被本地 LRU 淘汰
    dev.localCache.delete('kw_1_320k');
    dev.setUnmetered(true);
    await dev.service.drainQueue();

    // kw_1 被无报错清理，kw_2 成功上传
    expect(dev.service.stats()).toMatchObject({ objectCount: 1, pendingCount: 0, failedCount: 0 });
    expect(dev.service.lookup('kw_1')).toBeNull();
    expect(dev.service.lookup('kw_2')).not.toBeNull();
    dev.service.dispose();
  });

  it('上传失败按指数退避，3 次后标记 failed 并支持 retryFailed 恢复；支持 128k 升级到 320k', async () => {
    const dev = makeDevice();
    dev.localCache.set('kw_5_128k', { bytes: Buffer.alloc(250 * 1024, 3), mime: 'audio/mpeg' });

    // 先设好失败，因为 considerArchive 入队后会立即触发第 1 次 drain
    dev.setFailNextUpload(new Error('network reset'));
    await dev.service.considerArchive({
      songId: 'kw_5',
      canonicalId: 'kw_5',
      cacheKey: 'kw_5_128k',
      quality: '128k',
      actualDurationMs: 200_000,
      expectedIntervalMs: 200_000,
      listenedMs: 30_000,
      completedNaturally: false,
    });
    await dev.service.drainQueue();

    // 模拟第 2、3 次退避后仍失败
    for (let i = 0; i < 2; i++) {
      nowMs += 15 * 60_000;
      dev.setFailNextUpload(new Error('network reset'));
      await dev.service.drainQueue();
    }
    expect(dev.service.stats()).toMatchObject({ objectCount: 0, pendingCount: 0, failedCount: 1 });

    // 手动重试成功
    expect(dev.service.retryFailed()).toBe(1);
    await dev.service.drainQueue();
    expect(dev.service.lookup('kw_5')?.quality).toBe('128k');

    // 后续拿到 320k 原地覆盖升级
    dev.localCache.set('kw_5_320k', { bytes: Buffer.alloc(400 * 1024, 4), mime: 'audio/mpeg' });
    const up = await dev.service.considerArchive({
      songId: 'kw_5',
      canonicalId: 'kw_5',
      cacheKey: 'kw_5_320k',
      quality: '320k',
      actualDurationMs: 200_000,
      expectedIntervalMs: 200_000,
      listenedMs: 30_000,
      completedNaturally: false,
    });
    expect(up).toEqual({ enqueued: true, upgrade: true });
    await dev.service.drainQueue();
    expect(dev.service.lookup('kw_5')?.quality).toBe('320k');
    expect(dev.service.lookup('kw_5')?.size).toBe(400 * 1024);

    // 404 处理清理本地索引
    dev.service.handlePlaybackNotFound('kw_5');
    expect(dev.service.lookup('kw_5')).toBeNull();
    dev.service.dispose();
  });
});
