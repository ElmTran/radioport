/**
 * 云端音频索引（meta/v1/catalog.json）的数据格式、LWW 合并与 ETag 冲突重试同步。
 *
 * 协议见 docs/cloud-r2.md。纯 TS，可在 Node、RN 和桌面端复用。
 */
import type { R2Client } from './r2-client';

export const CATALOG_VERSION = 1;
export const CATALOG_KEY = 'meta/v1/catalog.json';
export const AUDIO_PREFIX = 'audio/v1/';

/**
 * 云端对象记录的音频音质。以前只有 128k / 320k，现在能拿到的都存（无损、空间音频、Hi-Res），
 * 旧索引里的值照样能读，新加的值旧客户端解析时会当作坏条目跳过，不影响其他条目。
 */
export const CLOUD_QUALITIES = ['128k', '320k', 'flac', 'flac24bit', 'spatial', 'hires'] as const;
export type CloudQuality = (typeof CLOUD_QUALITIES)[number];

export type CloudObjectEntry = {
  quality: CloudQuality;
  mime: string;
  size: number;
  durationMs: number;
  uploadedAt: number;
};

export type CloudAliasEntry = {
  target: string;
  updatedAt: number;
};

export type CatalogDoc = {
  version: 1;
  updatedAt: number;
  objects: Record<string, CloudObjectEntry>;
  alias: Record<string, CloudAliasEntry>;
  tombstones: Record<string, number>;
};

export type CatalogSyncStore = {
  exportCatalog(): CatalogDoc;
  applyCatalog(doc: CatalogDoc): void;
  getEtag(): string | null;
  setEtag(etag: string | null): void;
  isDirty(): boolean;
  setDirty(dirty: boolean): void;
};

export type SyncResult = {
  status: 'up-to-date' | 'pulled' | 'pushed' | 'merged';
  objectCount: number;
  etag: string | null;
};

const MAX_CONFLICT_RETRIES = 3;

export function audioObjectKey(canonicalId: string): string {
  return `${AUDIO_PREFIX}${canonicalId}`;
}

export function emptyCatalog(now = 0): CatalogDoc {
  return { version: CATALOG_VERSION, updatedAt: now, objects: {}, alias: {}, tombstones: {} };
}

function isCloudQuality(v: unknown): v is CloudQuality {
  return typeof v === 'string' && (CLOUD_QUALITIES as readonly string[]).includes(v);
}

/** 合并冲突时同时间戳取更高的音质；顺序和 core/player/logic.ts 的 TRY_QUALITIES 一致 */
const QUALITY_ORDER: readonly CloudQuality[] = ['128k', '320k', 'flac', 'spatial', 'flac24bit', 'hires'];

function qualityRank(q: CloudQuality): number {
  return QUALITY_ORDER.indexOf(q) + 1;
}

/** 宽容解析云端索引：过滤掉坏字段或损坏条目，不让单个脏记录破坏整个曲库 */
export function parseCatalog(raw: unknown): CatalogDoc {
  const doc = emptyCatalog();
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return doc;
  const r = raw as Record<string, unknown>;
  if (typeof r.updatedAt === 'number' && Number.isFinite(r.updatedAt)) doc.updatedAt = r.updatedAt;

  if (r.objects && typeof r.objects === 'object' && !Array.isArray(r.objects)) {
    for (const [id, val] of Object.entries(r.objects as Record<string, unknown>)) {
      if (!id || !val || typeof val !== 'object') continue;
      const o = val as Record<string, unknown>;
      if (!isCloudQuality(o.quality)) continue;
      if (typeof o.mime !== 'string' || !o.mime) continue;
      if (typeof o.size !== 'number' || !Number.isFinite(o.size) || o.size <= 0) continue;
      if (typeof o.durationMs !== 'number' || !Number.isFinite(o.durationMs) || o.durationMs < 0) continue;
      if (typeof o.uploadedAt !== 'number' || !Number.isFinite(o.uploadedAt)) continue;
      doc.objects[id] = {
        quality: o.quality,
        mime: o.mime,
        size: o.size,
        durationMs: o.durationMs,
        uploadedAt: o.uploadedAt,
      };
    }
  }

  if (r.alias && typeof r.alias === 'object' && !Array.isArray(r.alias)) {
    for (const [songId, val] of Object.entries(r.alias as Record<string, unknown>)) {
      if (!songId) continue;
      if (typeof val === 'string' && val) {
        doc.alias[songId] = { target: val, updatedAt: doc.updatedAt };
      } else if (val && typeof val === 'object') {
        const a = val as Record<string, unknown>;
        if (typeof a.target === 'string' && a.target && typeof a.updatedAt === 'number' && Number.isFinite(a.updatedAt)) {
          doc.alias[songId] = { target: a.target, updatedAt: a.updatedAt };
        }
      }
    }
  }

  if (r.tombstones && typeof r.tombstones === 'object' && !Array.isArray(r.tombstones)) {
    for (const [id, ts] of Object.entries(r.tombstones as Record<string, unknown>)) {
      if (id && typeof ts === 'number' && Number.isFinite(ts)) {
        doc.tombstones[id] = ts;
      }
    }
  }

  return doc;
}

/**
 * LWW 合并本地与远端索引：
 * - tombstones 取更大时间戳
 * - objects 被更晚 tombstone 覆盖的丢弃；两侧都有时取 uploadedAt 更新的，时间戳相同优先高音质
 * - alias 两侧都有时取 updatedAt 更新的，并剔除指向已删除对象的悬空别名
 */
export function mergeCatalog(local: CatalogDoc, remote: CatalogDoc, now = Date.now()): CatalogDoc {
  const tombstones: Record<string, number> = { ...remote.tombstones };
  for (const [id, ts] of Object.entries(local.tombstones)) {
    tombstones[id] = Math.max(tombstones[id] ?? 0, ts);
  }

  const objects: Record<string, CloudObjectEntry> = {};
  const allObjIds = new Set([...Object.keys(remote.objects), ...Object.keys(local.objects)]);
  for (const id of allObjIds) {
    const a = local.objects[id];
    const b = remote.objects[id];
    let winner: CloudObjectEntry | undefined;
    if (a && b) {
      if (a.uploadedAt > b.uploadedAt) winner = a;
      else if (b.uploadedAt > a.uploadedAt) winner = b;
      else winner = qualityRank(a.quality) >= qualityRank(b.quality) ? a : b;
    } else {
      winner = a ?? b;
    }
    if (!winner) continue;
    const deletedAt = tombstones[id] ?? 0;
    if (deletedAt >= winner.uploadedAt) continue;
    objects[id] = { ...winner };
  }

  const alias: Record<string, CloudAliasEntry> = {};
  const allAliasIds = new Set([...Object.keys(remote.alias), ...Object.keys(local.alias)]);
  for (const songId of allAliasIds) {
    const a = local.alias[songId];
    const b = remote.alias[songId];
    const winner = a && b ? (a.updatedAt >= b.updatedAt ? a : b) : (a ?? b);
    if (!winner) continue;
    const deletedAt = tombstones[songId] ?? 0;
    if (deletedAt >= winner.updatedAt) continue;
    if (!objects[winner.target]) continue;
    alias[songId] = { ...winner };
  }

  const updatedAt = Math.max(local.updatedAt, remote.updatedAt, now);
  return { version: CATALOG_VERSION, updatedAt, objects, alias, tombstones };
}

/** 判断合并结果与远端内容是否一致（忽略 updatedAt） */
export function catalogContentEquals(a: CatalogDoc, b: CatalogDoc): boolean {
  const objA = Object.keys(a.objects);
  const objB = Object.keys(b.objects);
  if (objA.length !== objB.length) return false;
  for (const k of objA) {
    const x = a.objects[k]!;
    const y = b.objects[k];
    if (!y || x.quality !== y.quality || x.mime !== y.mime || x.size !== y.size || x.durationMs !== y.durationMs || x.uploadedAt !== y.uploadedAt) {
      return false;
    }
  }
  const alA = Object.keys(a.alias);
  const alB = Object.keys(b.alias);
  if (alA.length !== alB.length) return false;
  for (const k of alA) {
    const x = a.alias[k]!;
    const y = b.alias[k];
    if (!y || x.target !== y.target || x.updatedAt !== y.updatedAt) return false;
  }
  const tmA = Object.keys(a.tombstones);
  const tmB = Object.keys(b.tombstones);
  if (tmA.length !== tmB.length) return false;
  for (const k of tmA) {
    if (a.tombstones[k] !== b.tombstones[k]) return false;
  }
  return true;
}

/**
 * 双向同步 meta/v1/catalog.json：
 * - 先用 If-None-Match 拉取；如果 304 且本地无脏改动直接结束
 * - 若本地有改动或合并后与远端不同，带 If-Match 写回；遇 412 冲突时重拉合并再试，最多 3 次
 */
export async function syncCatalog(
  client: Pick<R2Client, 'getJson' | 'putJson'>,
  store: CatalogSyncStore,
  now: () => number = Date.now,
): Promise<SyncResult> {
  let etag = store.getEtag();

  for (let attempt = 0; attempt <= MAX_CONFLICT_RETRIES; attempt++) {
    const dirty = store.isDirty();
    const got = await client.getJson<unknown>(CATALOG_KEY, attempt === 0 ? etag : null);

    if (got.status === 'not-modified') {
      if (!dirty) {
        const local = store.exportCatalog();
        return { status: 'up-to-date', objectCount: Object.keys(local.objects).length, etag };
      }
      // 远端和上次一致，直接按现有 etag 推送本地变更
      const local = store.exportCatalog();
      const doc: CatalogDoc = { ...local, updatedAt: Math.max(local.updatedAt, now()) };
      const put = await client.putJson(CATALOG_KEY, doc, etag);
      if (put.status === 'ok') {
        store.setEtag(put.etag);
        store.setDirty(false);
        return { status: 'pushed', objectCount: Object.keys(doc.objects).length, etag: put.etag };
      }
      // 412：并发被别端改了，下一轮绕过 If-None-Match 重新拉取合并
      etag = null;
      continue;
    }

    const remoteExists = got.status === 'ok';
    const remoteDoc = remoteExists ? parseCatalog(got.data) : emptyCatalog(0);
    const remoteEtag = remoteExists ? got.etag : null;
    const localDoc = store.exportCatalog();
    const merged = mergeCatalog(localDoc, remoteDoc, now());

    const localChanged = !catalogContentEquals(localDoc, merged);
    const remoteNeedsWrite = !remoteExists ? Object.keys(merged.objects).length > 0 || Object.keys(merged.tombstones).length > 0 : !catalogContentEquals(remoteDoc, merged);

    if (!remoteNeedsWrite) {
      if (localChanged) store.applyCatalog(merged);
      store.setEtag(remoteEtag);
      store.setDirty(false);
      return {
        status: localChanged ? 'pulled' : 'up-to-date',
        objectCount: Object.keys(merged.objects).length,
        etag: remoteEtag,
      };
    }

    const put = await client.putJson(CATALOG_KEY, merged, remoteExists ? remoteEtag : null);
    if (put.status === 'ok') {
      store.applyCatalog(merged);
      store.setEtag(put.etag);
      store.setDirty(false);
      return {
        status: localChanged ? 'merged' : 'pushed',
        objectCount: Object.keys(merged.objects).length,
        etag: put.etag,
      };
    }

    // 412 冲突：重试
    etag = null;
  }

  throw new Error('云端索引并发冲突次数过多，请稍后重试');
}
