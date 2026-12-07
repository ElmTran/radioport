/**
 * 数据层：歌单、歌曲、最近播放、各类缓存。
 *
 * SQL 和 DAO 写在 core 里，驱动通过 SqlDriver 注入：
 * - App：expo-sqlite 的同步 API（src/data/driver.ts）
 * - 测试：node:sqlite（tests/support/node-sqlite.ts）
 *
 * 歌曲以 lx 新版 MusicInfo 的 JSON 原样保存（meta 不裁剪），
 * 另外抽出几个列用于查询和排序。
 */

import type { CatalogDoc, CloudObjectEntry, CloudQuality } from '../cloud/catalog';
import { CATALOG_VERSION } from '../cloud/catalog';

export type SqlValue = string | number | null;

export type SqlDriver = {
  exec(sql: string): void;
  run(sql: string, params?: SqlValue[]): { changes: number };
  all<T>(sql: string, params?: SqlValue[]): T[];
  get<T>(sql: string, params?: SqlValue[]): T | undefined;
  transaction(fn: () => void): void;
};

// -------------------------------------------------------------------- 迁移

/** 每个元素是一个版本。只能追加，不能修改已发布的版本 */
export const MIGRATIONS: readonly string[] = [
  // v1
  `
  CREATE TABLE playlist (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    position INTEGER NOT NULL,
    source TEXT,
    source_list_id TEXT,
    updated_at INTEGER NOT NULL
  );
  CREATE TABLE song (
    id TEXT PRIMARY KEY,
    source TEXT NOT NULL,
    name TEXT NOT NULL,
    singer TEXT NOT NULL,
    json TEXT NOT NULL
  );
  CREATE TABLE playlist_song (
    playlist_id TEXT NOT NULL REFERENCES playlist(id) ON DELETE CASCADE,
    song_id TEXT NOT NULL REFERENCES song(id),
    position INTEGER NOT NULL,
    added_at INTEGER NOT NULL,
    PRIMARY KEY (playlist_id, song_id)
  );
  CREATE INDEX playlist_song_order ON playlist_song(playlist_id, position);
  CREATE TABLE history (
    song_id TEXT PRIMARY KEY REFERENCES song(id),
    played_at INTEGER NOT NULL
  );
  CREATE INDEX history_time ON history(played_at DESC);
  CREATE TABLE cache (
    kind TEXT NOT NULL,
    key TEXT NOT NULL,
    value TEXT NOT NULL,
    expires_at INTEGER,
    PRIMARY KEY (kind, key)
  );
  INSERT INTO playlist (id, name, position, updated_at) VALUES ('love', '我喜欢', 0, 0);
  `,
  // v2：R2 云端音频索引镜像与持久化上传队列
  `
  CREATE TABLE cloud_object (
    canonical_id TEXT PRIMARY KEY,
    quality TEXT NOT NULL,
    mime TEXT NOT NULL,
    size INTEGER NOT NULL,
    duration_ms INTEGER NOT NULL,
    uploaded_at INTEGER NOT NULL
  );
  CREATE TABLE cloud_alias (
    song_id TEXT PRIMARY KEY,
    canonical_id TEXT NOT NULL,
    updated_at INTEGER NOT NULL
  );
  CREATE TABLE cloud_tombstone (
    id TEXT PRIMARY KEY,
    deleted_at INTEGER NOT NULL
  );
  CREATE TABLE upload_queue (
    canonical_id TEXT PRIMARY KEY,
    song_id TEXT NOT NULL,
    cache_key TEXT NOT NULL,
    quality TEXT NOT NULL,
    mime TEXT NOT NULL,
    size INTEGER NOT NULL,
    duration_ms INTEGER NOT NULL,
    status TEXT NOT NULL,
    attempts INTEGER NOT NULL,
    next_retry_at INTEGER NOT NULL,
    last_error TEXT,
    created_at INTEGER NOT NULL
  );
  CREATE INDEX upload_queue_due ON upload_queue(status, next_retry_at, created_at);
  CREATE TABLE cloud_meta (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL
  );
  `,
];

export function migrate(db: SqlDriver): number {
  db.exec('PRAGMA foreign_keys = ON');
  const row = db.get<{ user_version: number }>('PRAGMA user_version');
  const from = row?.user_version ?? 0;
  for (let v = from; v < MIGRATIONS.length; v++) {
    db.transaction(() => {
      db.exec(MIGRATIONS[v] as string);
      db.exec(`PRAGMA user_version = ${v + 1}`);
    });
  }
  return MIGRATIONS.length;
}

// -------------------------------------------------------------------- 类型

/**
 * 歌单往前或往后挪一位之后的顺序（交给 reorderPlaylists）。"我喜欢"固定在第一个，不参与。
 * 已经到头、或者是"我喜欢"时返回 null。
 */
export function movedPlaylistOrder(ids: string[], id: string, delta: -1 | 1): string[] | null {
  if (id === LOVE_ID) return null;
  const rest = ids.filter((x) => x !== LOVE_ID);
  const i = rest.indexOf(id);
  const j = i + delta;
  if (i < 0 || j < 0 || j >= rest.length) return null;
  const next = rest.slice();
  next[i] = rest[j] as string;
  next[j] = id;
  return next;
}

export type SongRecord = { id: string; source: string; name: string; singer: string } & Record<string, unknown>;

export type Playlist = {
  id: string;
  name: string;
  position: number;
  source: string | null;
  sourceListId: string | null;
  updatedAt: number;
  count: number;
};

export const LOVE_ID = 'love';
export const HISTORY_LIMIT = 500;

export type UploadStatus = 'pending' | 'uploading' | 'failed';

export type UploadTaskInput = {
  canonicalId: string;
  songId: string;
  cacheKey: string;
  quality: CloudQuality;
  mime: string;
  size: number;
  durationMs: number;
};

export type UploadTask = UploadTaskInput & {
  status: UploadStatus;
  attempts: number;
  nextRetryAt: number;
  lastError: string | null;
  createdAt: number;
};

export type CloudStats = {
  objectCount: number;
  totalBytes: number;
  pendingCount: number;
  failedCount: number;
};

// -------------------------------------------------------------------- DAO

export class Library {
  constructor(
    private db: SqlDriver,
    private now: () => number = Date.now,
  ) {}

  // ---- 歌单

  playlists(): Playlist[] {
    return this.db
      .all<{
        id: string;
        name: string;
        position: number;
        source: string | null;
        source_list_id: string | null;
        updated_at: number;
        count: number;
      }>(
        `SELECT p.*, (SELECT COUNT(*) FROM playlist_song s WHERE s.playlist_id = p.id) AS count
         FROM playlist p ORDER BY p.position`,
      )
      .map((r) => ({
        id: r.id,
        name: r.name,
        position: r.position,
        source: r.source,
        sourceListId: r.source_list_id,
        updatedAt: r.updated_at,
        count: r.count,
      }));
  }

  createPlaylist(p: { id: string; name: string; source?: string; sourceListId?: string }): void {
    const pos = this.db.get<{ n: number }>('SELECT COALESCE(MAX(position), 0) + 1 AS n FROM playlist')?.n ?? 1;
    this.db.run('INSERT INTO playlist (id, name, position, source, source_list_id, updated_at) VALUES (?, ?, ?, ?, ?, ?)', [
      p.id,
      p.name,
      pos,
      p.source ?? null,
      p.sourceListId ?? null,
      this.now(),
    ]);
  }

  renamePlaylist(id: string, name: string): void {
    this.db.run('UPDATE playlist SET name = ?, updated_at = ? WHERE id = ?', [name, this.now(), id]);
  }

  /** "我喜欢"不能删 */
  deletePlaylist(id: string): void {
    if (id === LOVE_ID) throw new Error('"我喜欢"不能删除');
    this.db.run('DELETE FROM playlist WHERE id = ?', [id]);
  }

  /** 调整歌单顺序。"我喜欢"始终在第一个 */
  reorderPlaylists(ids: string[]): void {
    const rest = ids.filter((id) => id !== LOVE_ID);
    this.db.transaction(() => {
      rest.forEach((id, i) => this.db.run('UPDATE playlist SET position = ? WHERE id = ?', [i + 1, id]));
    });
  }

  // ---- 歌曲

  private upsertSong(s: SongRecord): void {
    this.db.run(
      `INSERT INTO song (id, source, name, singer, json) VALUES (?, ?, ?, ?, ?)
       ON CONFLICT(id) DO UPDATE SET name = excluded.name, singer = excluded.singer, json = excluded.json`,
      [s.id, s.source, s.name, s.singer ?? '', JSON.stringify(s)],
    );
  }

  songs(playlistId: string): SongRecord[] {
    return this.db
      .all<{ json: string }>(
        `SELECT s.json FROM playlist_song ps JOIN song s ON s.id = ps.song_id
         WHERE ps.playlist_id = ? ORDER BY ps.position`,
        [playlistId],
      )
      .map((r) => JSON.parse(r.json) as SongRecord);
  }

  /** 歌单的前几首，给歌单卡片挑封面用。不用把整个歌单读出来 */
  songsPreview(playlistId: string, limit: number): SongRecord[] {
    return this.db
      .all<{ json: string }>(
        `SELECT s.json FROM playlist_song ps JOIN song s ON s.id = ps.song_id
         WHERE ps.playlist_id = ? ORDER BY ps.position LIMIT ?`,
        [playlistId, limit],
      )
      .map((r) => JSON.parse(r.json) as SongRecord);
  }

  /** 歌单里每首歌的时长文字（mm:ss，可能为空），算总时长用。只取 interval 字段，不解析整首歌 */
  intervals(playlistId: string): (string | null)[] {
    return this.db
      .all<{ interval: string | null }>(
        `SELECT json_extract(s.json, '$.interval') AS interval FROM playlist_song ps JOIN song s ON s.id = ps.song_id
         WHERE ps.playlist_id = ? ORDER BY ps.position`,
        [playlistId],
      )
      .map((r) => r.interval);
  }

  /** 列表内搜索：歌名或歌手包含关键字（不区分大小写） */
  /** 这首歌在不在这个歌单里（播放页的"喜欢"状态） */
  hasSong(playlistId: string, songId: string): boolean {
    return !!this.db.get<{ x: number }>('SELECT 1 AS x FROM playlist_song WHERE playlist_id = ? AND song_id = ?', [playlistId, songId]);
  }

  searchIn(playlistId: string, keyword: string): SongRecord[] {
    const k = `%${keyword.replace(/[%_\\]/g, (c) => `\\${c}`)}%`;
    return this.db
      .all<{ json: string }>(
        `SELECT s.json FROM playlist_song ps JOIN song s ON s.id = ps.song_id
         WHERE ps.playlist_id = ? AND (s.name LIKE ? ESCAPE '\\' OR s.singer LIKE ? ESCAPE '\\')
         ORDER BY ps.position`,
        [playlistId, k, k],
      )
      .map((r) => JSON.parse(r.json) as SongRecord);
  }

  /**
   * 添加歌曲。同一列表里 id 相同的只保留一首。
   * at：'end' 追加到末尾，'start' 插到最前面。返回实际新增的数量。
   */
  addSongs(playlistId: string, songs: SongRecord[], at: 'end' | 'start' = 'end'): number {
    let added = 0;
    this.db.transaction(() => {
      const existing = new Set(
        this.db.all<{ song_id: string }>('SELECT song_id FROM playlist_song WHERE playlist_id = ?', [playlistId]).map((r) => r.song_id),
      );
      const fresh: SongRecord[] = [];
      for (const s of songs) {
        if (existing.has(s.id)) continue;
        existing.add(s.id);
        fresh.push(s);
      }
      if (!fresh.length) return;
      const bounds = this.db.get<{ lo: number | null; hi: number | null }>(
        'SELECT MIN(position) AS lo, MAX(position) AS hi FROM playlist_song WHERE playlist_id = ?',
        [playlistId],
      );
      let pos = at === 'end' ? (bounds?.hi ?? -1) + 1 : (bounds?.lo ?? 0) - fresh.length;
      const t = this.now();
      for (const s of fresh) {
        this.upsertSong(s);
        this.db.run('INSERT INTO playlist_song (playlist_id, song_id, position, added_at) VALUES (?, ?, ?, ?)', [playlistId, s.id, pos++, t]);
      }
      this.touch(playlistId);
      added = fresh.length;
    });
    return added;
  }

  removeSongs(playlistId: string, songIds: string[]): void {
    this.db.transaction(() => {
      for (const id of songIds) this.db.run('DELETE FROM playlist_song WHERE playlist_id = ? AND song_id = ?', [playlistId, id]);
      this.touch(playlistId);
    });
  }

  moveSongs(from: string, to: string, songIds: string[]): void {
    const all = this.songs(from);
    const pick = all.filter((s) => songIds.includes(s.id));
    this.db.transaction(() => {
      this.addSongs(to, pick);
      this.removeSongs(from, songIds);
    });
  }

  /** 拖拽排序：按给定顺序重写 position */
  reorderSongs(playlistId: string, songIds: string[]): void {
    this.db.transaction(() => {
      songIds.forEach((id, i) =>
        this.db.run('UPDATE playlist_song SET position = ? WHERE playlist_id = ? AND song_id = ?', [i, playlistId, id]),
      );
      this.touch(playlistId);
    });
  }

  /** 收藏的在线歌单重新拉取后整体替换 */
  replaceSongs(playlistId: string, songs: SongRecord[]): void {
    this.db.transaction(() => {
      this.db.run('DELETE FROM playlist_song WHERE playlist_id = ?', [playlistId]);
      this.addSongs(playlistId, songs);
    });
  }

  /**
   * 换源：所有歌单和最近播放里的 oldId 换成 next，位置和添加时间不变。
   * 已经有 next 的歌单（最近播放）只删掉旧的那首。返回改动过的歌单 id，按歌单顺序。
   */
  swapSong(oldId: string, next: SongRecord): string[] {
    if (oldId === next.id) return [];
    let changed: string[] = [];
    this.db.transaction(() => {
      this.upsertSong(next);
      changed = this.db
        .all<{ id: string }>(
          `SELECT p.id FROM playlist p JOIN playlist_song ps ON ps.playlist_id = p.id
           WHERE ps.song_id = ? ORDER BY p.position`,
          [oldId],
        )
        .map((r) => r.id);
      for (const id of changed) {
        if (this.hasSong(id, next.id)) this.db.run('DELETE FROM playlist_song WHERE playlist_id = ? AND song_id = ?', [id, oldId]);
        else this.db.run('UPDATE playlist_song SET song_id = ? WHERE playlist_id = ? AND song_id = ?', [next.id, id, oldId]);
        this.touch(id);
      }
      if (this.db.get<{ x: number }>('SELECT 1 AS x FROM history WHERE song_id = ?', [next.id])) {
        this.db.run('DELETE FROM history WHERE song_id = ?', [oldId]);
      } else {
        this.db.run('UPDATE history SET song_id = ? WHERE song_id = ?', [next.id, oldId]);
      }
    });
    return changed;
  }

  private touch(playlistId: string): void {
    this.db.run('UPDATE playlist SET updated_at = ? WHERE id = ?', [this.now(), playlistId]);
  }

  // ---- 最近播放

  recordPlay(s: SongRecord): void {
    this.db.transaction(() => {
      this.upsertSong(s);
      this.db.run(
        'INSERT INTO history (song_id, played_at) VALUES (?, ?) ON CONFLICT(song_id) DO UPDATE SET played_at = excluded.played_at',
        [s.id, this.now()],
      );
      this.db.run(
        `DELETE FROM history WHERE song_id IN (
           SELECT song_id FROM history ORDER BY played_at DESC LIMIT -1 OFFSET ?
         )`,
        [HISTORY_LIMIT],
      );
    });
  }

  /** 从最近播放里删掉这几首（列表左滑移除） */
  removeHistory(songIds: string[]): void {
    this.db.transaction(() => {
      for (const id of songIds) this.db.run('DELETE FROM history WHERE song_id = ?', [id]);
    });
  }

  history(limit = HISTORY_LIMIT): SongRecord[] {
    return this.db
      .all<{ json: string }>('SELECT s.json FROM history h JOIN song s ON s.id = h.song_id ORDER BY h.played_at DESC LIMIT ?', [limit])
      .map((r) => JSON.parse(r.json) as SongRecord);
  }

  // ---- 缓存（播放链接、歌词、换源结果）

  cacheGet(kind: string, key: string): string | undefined {
    const r = this.db.get<{ value: string; expires_at: number | null }>('SELECT value, expires_at FROM cache WHERE kind = ? AND key = ?', [kind, key]);
    if (!r) return undefined;
    if (r.expires_at !== null && r.expires_at <= this.now()) {
      this.db.run('DELETE FROM cache WHERE kind = ? AND key = ?', [kind, key]);
      return undefined;
    }
    return r.value;
  }

  cacheSet(kind: string, key: string, value: string, ttlMs?: number): void {
    this.db.run(
      `INSERT INTO cache (kind, key, value, expires_at) VALUES (?, ?, ?, ?)
       ON CONFLICT(kind, key) DO UPDATE SET value = excluded.value, expires_at = excluded.expires_at`,
      [kind, key, value, ttlMs === undefined ? null : this.now() + ttlMs],
    );
  }

  cacheClear(kind?: string): void {
    if (kind) this.db.run('DELETE FROM cache WHERE kind = ?', [kind]);
    else this.db.run('DELETE FROM cache');
  }

  /** 删掉一条缓存。本地音频缓存判定为脏（试听片段、广告）时，连它存的链接一起删 */
  cacheDelete(kind: string, key: string): void {
    this.db.run('DELETE FROM cache WHERE kind = ? AND key = ?', [kind, key]);
  }

  // ---- 云端索引与转存队列（R2）

  isSongInAnyPlaylist(songId: string): boolean {
    return !!this.db.get<{ x: number }>('SELECT 1 AS x FROM playlist_song WHERE song_id = ? LIMIT 1', [songId]);
  }

  cloudGetObject(canonicalId: string): CloudObjectEntry | null {
    const r = this.db.get<{
      quality: CloudQuality;
      mime: string;
      size: number;
      duration_ms: number;
      uploaded_at: number;
    }>('SELECT quality, mime, size, duration_ms, uploaded_at FROM cloud_object WHERE canonical_id = ?', [canonicalId]);
    if (!r) return null;
    return { quality: r.quality, mime: r.mime, size: r.size, durationMs: r.duration_ms, uploadedAt: r.uploaded_at };
  }

  /** 先按原 songId 查，再查换源别名映射 */
  cloudResolve(songId: string): { canonicalId: string; entry: CloudObjectEntry } | null {
    const direct = this.cloudGetObject(songId);
    if (direct) return { canonicalId: songId, entry: direct };
    const alias = this.db.get<{ canonical_id: string }>('SELECT canonical_id FROM cloud_alias WHERE song_id = ?', [songId]);
    if (!alias) return null;
    const entry = this.cloudGetObject(alias.canonical_id);
    if (!entry) return null;
    return { canonicalId: alias.canonical_id, entry };
  }

  cloudPutObject(canonicalId: string, entry: CloudObjectEntry): void {
    this.db.transaction(() => {
      this.db.run(
        `INSERT INTO cloud_object (canonical_id, quality, mime, size, duration_ms, uploaded_at)
         VALUES (?, ?, ?, ?, ?, ?)
         ON CONFLICT(canonical_id) DO UPDATE SET
           quality = excluded.quality,
           mime = excluded.mime,
           size = excluded.size,
           duration_ms = excluded.duration_ms,
           uploaded_at = excluded.uploaded_at`,
        [canonicalId, entry.quality, entry.mime, entry.size, entry.durationMs, entry.uploadedAt],
      );
      this.db.run('DELETE FROM cloud_tombstone WHERE id = ?', [canonicalId]);
      this.cloudMetaSet('catalog_dirty', '1');
    });
  }

  cloudPutAlias(songId: string, canonicalId: string, updatedAt = this.now()): void {
    if (songId === canonicalId) return;
    this.db.transaction(() => {
      this.db.run(
        `INSERT INTO cloud_alias (song_id, canonical_id, updated_at)
         VALUES (?, ?, ?)
         ON CONFLICT(song_id) DO UPDATE SET canonical_id = excluded.canonical_id, updated_at = excluded.updated_at`,
        [songId, canonicalId, updatedAt],
      );
      this.db.run('DELETE FROM cloud_tombstone WHERE id = ?', [songId]);
      this.cloudMetaSet('catalog_dirty', '1');
    });
  }

  cloudRemoveObject(canonicalId: string, deletedAt = this.now()): void {
    this.db.transaction(() => {
      this.db.run('DELETE FROM cloud_object WHERE canonical_id = ?', [canonicalId]);
      this.db.run('DELETE FROM cloud_alias WHERE canonical_id = ?', [canonicalId]);
      this.db.run(
        `INSERT INTO cloud_tombstone (id, deleted_at) VALUES (?, ?)
         ON CONFLICT(id) DO UPDATE SET deleted_at = MAX(deleted_at, excluded.deleted_at)`,
        [canonicalId, deletedAt],
      );
      this.cloudMetaSet('catalog_dirty', '1');
    });
  }

  cloudExportCatalog(): CatalogDoc {
    const objects: CatalogDoc['objects'] = {};
    let updatedAt = 0;
    for (const r of this.db.all<{
      canonical_id: string;
      quality: CloudQuality;
      mime: string;
      size: number;
      duration_ms: number;
      uploaded_at: number;
    }>('SELECT canonical_id, quality, mime, size, duration_ms, uploaded_at FROM cloud_object')) {
      objects[r.canonical_id] = {
        quality: r.quality,
        mime: r.mime,
        size: r.size,
        durationMs: r.duration_ms,
        uploadedAt: r.uploaded_at,
      };
      if (r.uploaded_at > updatedAt) updatedAt = r.uploaded_at;
    }

    const alias: CatalogDoc['alias'] = {};
    for (const r of this.db.all<{ song_id: string; canonical_id: string; updated_at: number }>(
      'SELECT song_id, canonical_id, updated_at FROM cloud_alias',
    )) {
      alias[r.song_id] = { target: r.canonical_id, updatedAt: r.updated_at };
      if (r.updated_at > updatedAt) updatedAt = r.updated_at;
    }

    const tombstones: CatalogDoc['tombstones'] = {};
    for (const r of this.db.all<{ id: string; deleted_at: number }>('SELECT id, deleted_at FROM cloud_tombstone')) {
      tombstones[r.id] = r.deleted_at;
      if (r.deleted_at > updatedAt) updatedAt = r.deleted_at;
    }

    return { version: CATALOG_VERSION, updatedAt, objects, alias, tombstones };
  }

  cloudApplyCatalog(doc: CatalogDoc): void {
    this.db.transaction(() => {
      this.db.run('DELETE FROM cloud_object');
      this.db.run('DELETE FROM cloud_alias');
      this.db.run('DELETE FROM cloud_tombstone');
      for (const [id, o] of Object.entries(doc.objects)) {
        this.db.run(
          'INSERT INTO cloud_object (canonical_id, quality, mime, size, duration_ms, uploaded_at) VALUES (?, ?, ?, ?, ?, ?)',
          [id, o.quality, o.mime, o.size, o.durationMs, o.uploadedAt],
        );
      }
      for (const [songId, a] of Object.entries(doc.alias)) {
        this.db.run('INSERT INTO cloud_alias (song_id, canonical_id, updated_at) VALUES (?, ?, ?)', [songId, a.target, a.updatedAt]);
      }
      for (const [id, ts] of Object.entries(doc.tombstones)) {
        this.db.run('INSERT INTO cloud_tombstone (id, deleted_at) VALUES (?, ?)', [id, ts]);
      }
    });
  }

  cloudMetaGet(key: string): string | null {
    return this.db.get<{ value: string }>('SELECT value FROM cloud_meta WHERE key = ?', [key])?.value ?? null;
  }

  cloudMetaSet(key: string, value: string | null): void {
    if (value === null) {
      this.db.run('DELETE FROM cloud_meta WHERE key = ?', [key]);
      return;
    }
    this.db.run(
      `INSERT INTO cloud_meta (key, value) VALUES (?, ?)
       ON CONFLICT(key) DO UPDATE SET value = excluded.value`,
      [key, value],
    );
  }

  cloudStats(): CloudStats {
    const obj = this.db.get<{ c: number; s: number }>('SELECT COUNT(*) AS c, COALESCE(SUM(size), 0) AS s FROM cloud_object');
    const pending = this.db.get<{ c: number }>("SELECT COUNT(*) AS c FROM upload_queue WHERE status IN ('pending', 'uploading')");
    const failed = this.db.get<{ c: number }>("SELECT COUNT(*) AS c FROM upload_queue WHERE status = 'failed'");
    return {
      objectCount: obj?.c ?? 0,
      totalBytes: obj?.s ?? 0,
      pendingCount: pending?.c ?? 0,
      failedCount: failed?.c ?? 0,
    };
  }

  uploadEnqueue(task: UploadTaskInput): void {
    const t = this.now();
    this.db.run(
      `INSERT INTO upload_queue (
         canonical_id, song_id, cache_key, quality, mime, size, duration_ms,
         status, attempts, next_retry_at, last_error, created_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, 'pending', 0, 0, NULL, ?)
       ON CONFLICT(canonical_id) DO UPDATE SET
         song_id = excluded.song_id,
         cache_key = excluded.cache_key,
         quality = excluded.quality,
         mime = excluded.mime,
         size = excluded.size,
         duration_ms = excluded.duration_ms,
         status = 'pending',
         attempts = 0,
         next_retry_at = 0,
         last_error = NULL`,
      [task.canonicalId, task.songId, task.cacheKey, task.quality, task.mime, task.size, task.durationMs, t],
    );
  }

  uploadNextDue(nowMs = this.now()): UploadTask | null {
    const r = this.db.get<{
      canonical_id: string;
      song_id: string;
      cache_key: string;
      quality: CloudQuality;
      mime: string;
      size: number;
      duration_ms: number;
      status: UploadStatus;
      attempts: number;
      next_retry_at: number;
      last_error: string | null;
      created_at: number;
    }>(
      `SELECT * FROM upload_queue
       WHERE status = 'pending' AND next_retry_at <= ?
       ORDER BY created_at ASC LIMIT 1`,
      [nowMs],
    );
    return r ? mapUploadRow(r) : null;
  }

  uploadNextRetryTime(): number | null {
    const r = this.db.get<{ t: number | null }>("SELECT MIN(next_retry_at) AS t FROM upload_queue WHERE status = 'pending' AND next_retry_at > 0");
    return r?.t ?? null;
  }

  uploadMarkUploading(canonicalId: string): void {
    this.db.run("UPDATE upload_queue SET status = 'uploading' WHERE canonical_id = ?", [canonicalId]);
  }

  uploadMarkRetry(canonicalId: string, attempts: number, nextRetryAt: number, error: string): void {
    this.db.run(
      "UPDATE upload_queue SET status = 'pending', attempts = ?, next_retry_at = ?, last_error = ? WHERE canonical_id = ?",
      [attempts, nextRetryAt, error, canonicalId],
    );
  }

  uploadMarkFailed(canonicalId: string, attempts: number, error: string): void {
    this.db.run("UPDATE upload_queue SET status = 'failed', attempts = ?, last_error = ? WHERE canonical_id = ?", [attempts, error, canonicalId]);
  }

  uploadDelete(canonicalId: string): void {
    this.db.run('DELETE FROM upload_queue WHERE canonical_id = ?', [canonicalId]);
  }

  uploadResetUploading(): void {
    this.db.run("UPDATE upload_queue SET status = 'pending' WHERE status = 'uploading'");
  }

  uploadRetryAllFailed(): number {
    return this.db.run("UPDATE upload_queue SET status = 'pending', attempts = 0, next_retry_at = 0, last_error = NULL WHERE status = 'failed'").changes;
  }

  uploadList(limit = 50): UploadTask[] {
    return this.db
      .all<{
        canonical_id: string;
        song_id: string;
        cache_key: string;
        quality: CloudQuality;
        mime: string;
        size: number;
        duration_ms: number;
        status: UploadStatus;
        attempts: number;
        next_retry_at: number;
        last_error: string | null;
        created_at: number;
      }>('SELECT * FROM upload_queue ORDER BY created_at ASC LIMIT ?', [limit])
      .map(mapUploadRow);
  }
}

function mapUploadRow(r: {
  canonical_id: string;
  song_id: string;
  cache_key: string;
  quality: CloudQuality;
  mime: string;
  size: number;
  duration_ms: number;
  status: UploadStatus;
  attempts: number;
  next_retry_at: number;
  last_error: string | null;
  created_at: number;
}): UploadTask {
  return {
    canonicalId: r.canonical_id,
    songId: r.song_id,
    cacheKey: r.cache_key,
    quality: r.quality,
    mime: r.mime,
    size: r.size,
    durationMs: r.duration_ms,
    status: r.status,
    attempts: r.attempts,
    nextRetryAt: r.next_retry_at,
    lastError: r.last_error,
    createdAt: r.created_at,
  };
}
