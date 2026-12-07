/**
 * store/player.ts 的测试替身：假的原生播放器、假的取链服务、内存存储、AppState。
 *
 * 状态放在 globalThis 上：测试用 jest.isolateModules 每次重新加载 store（模块里有切歌计数等状态），
 * jest.mock 的工厂函数在每个隔离的模块表里会重新执行，靠 harness() 拿到的始终是同一份替身。
 */
import { jest } from '@jest/globals';

import type { ArchiveEnqueueResult, ArchiveRequest, CloudLookupHit } from '@/core/cloud';
import type { UrlResult, UrlSource } from '@/core/music/online';
import type { Platform } from '@/core/platform';
import type { MusicInfoOnline, OnlineSource, Quality } from '@/core/types/music';
import type { Engine, EngineEvent, EngineTrack } from '@/player/types';

import { createNodePlatform } from './node-platform';

export class FakeEngine implements Engine {
  calls: string[] = [];
  loads: { track: EngineTrack; opts?: { autoplay?: boolean; startMs?: number } }[] = [];
  cached = new Set<string>();
  cachedSize = new Map<string, number>();
  cachedMime = new Map<string, string>();
  /** 缓存音频的时长，L1 校验用；不设时为 0（视为读不到，不做判断） */
  cachedDuration = new Map<string, number>();
  uploads: { cacheKey: string; putUrl: string; headers: Record<string, string> }[] = [];
  unmetered = true;
  cacheLimit: number | null = null;
  /** 设为 Error 时 load 失败 */
  loadError: Error | null = null;
  private listeners = new Set<(e: EngineEvent) => void>();

  load = async (track: EngineTrack, opts?: { autoplay?: boolean; startMs?: number }) => {
    this.loads.push({ track, opts });
    this.calls.push(`load ${track.id}@${opts?.startMs ?? 0}`);
    if (this.loadError) throw this.loadError;
  };
  play = () => void this.calls.push('play');
  pause = () => void this.calls.push('pause');
  seekTo = (ms: number) => void this.calls.push(`seek ${ms}`);
  stop = () => void this.calls.push('stop');
  updateMetadata = (id: string, meta: Partial<EngineTrack>) => void this.calls.push(`meta ${id} ${meta.artwork ?? ''}`);
  isCached = async (key: string) => this.cached.has(key);
  getCachedInfo = async (key: string) => ({
    cached: this.cached.has(key),
    size: this.cachedSize.get(key) ?? (this.cached.has(key) ? 5_000_000 : 0),
    mime: this.cachedMime.get(key) ?? 'audio/mpeg',
    durationMs: this.cachedDuration.get(key) ?? 0,
  });
  removeCached = async (key: string) => {
    this.cached.delete(key);
    this.cachedSize.delete(key);
    this.cachedMime.delete(key);
    this.cachedDuration.delete(key);
    this.calls.push(`removeCached ${key}`);
  };
  uploadCached = async (cacheKey: string, putUrl: string, headers: Record<string, string>) => {
    this.uploads.push({ cacheKey, putUrl, headers });
  };
  isUnmeteredNetwork = async () => this.unmetered;
  setCacheLimit = (bytes: number) => {
    this.cacheLimit = bytes;
  };
  getCacheSize = async () => 0;
  clearCache = async () => {};
  addListener = (fn: (e: EngineEvent) => void) => {
    this.listeners.add(fn);
    return () => void this.listeners.delete(fn);
  };

  emit(e: EngineEvent) {
    for (const l of this.listeners) l(e);
  }
  playing(id: string) {
    this.emit({ type: 'state', id, status: 'ready', playing: true });
  }
  paused(id: string) {
    this.emit({ type: 'state', id, status: 'ready', playing: false });
  }
  /** 只看 load / seek / play / pause，忽略封面更新 */
  transport() {
    return this.calls.filter((c) => !c.startsWith('meta'));
  }
}

type UrlFn = (song: MusicInfoOnline, opts: { refresh?: boolean }) => UrlResult | Error;

export type Harness = {
  engine: FakeEngine;
  platform: Platform;
  /** null 表示没有导入音源 */
  source: UrlSource | null;
  /** 链接缓存（SQLite 的 cache 表），key 是 `url:${cacheKey}` */
  cache: Map<string, string>;
  urls: UrlFn;
  urlCalls: { id: string; refresh: boolean }[];
  pic: string | null;
  recorded: string[];
  appState: ((s: string) => void)[];
  cloudLookup: Map<string, CloudLookupHit>;
  cloudNotFound: string[];
  cloudArchiveCalls: ArchiveRequest[];
  cloudArchiveResult: (req: ArchiveRequest) => ArchiveEnqueueResult;
  /** App 切回前台时通知云端的次数 */
  cloudForeground: number;
  online: {
    getMusicUrl: (song: MusicInfoOnline, opts?: { refresh?: boolean }) => Promise<UrlResult>;
    getLyric: () => Promise<never>;
    getPic: () => Promise<{ url: string }>;
  };
};

let urlSeq = 0;

export const defaultUrls: UrlFn = (song) => ({ url: `http://u/${song.id}/${++urlSeq}`, quality: '320k', music: song, fromCache: false });

function create(platform: Platform): Harness {
  const h: Harness = {
    engine: new FakeEngine(),
    platform,
    source: { qualities: () => ['128k', '320k'], getMusicUrl: async () => 'unused' },
    cache: new Map(),
    urls: defaultUrls,
    urlCalls: [],
    pic: null,
    recorded: [],
    appState: [],
    cloudLookup: new Map(),
    cloudNotFound: [],
    cloudArchiveCalls: [],
    cloudArchiveResult: (req) =>
      req.completedNaturally || req.listenedMs >= 20_000
        ? { enqueued: true, upgrade: false }
        : { enqueued: false, reason: 'insufficient-listen' },
    cloudForeground: 0,
    online: {
      getMusicUrl: async (song, opts = {}) => {
        h.urlCalls.push({ id: song.id, refresh: !!opts.refresh });
        const r = h.urls(song, opts);
        if (r instanceof Error) throw r;
        return r;
      },
      getLyric: async () => {
        throw new Error('没有歌词');
      },
      getPic: async () => {
        if (!h.pic) throw new Error('没有封面');
        return { url: h.pic };
      },
    },
  };
  return h;
}

const g = globalThis as { __playerHarness?: Harness };

export function harness(): Harness {
  g.__playerHarness ??= create(createNodePlatform());
  return g.__playerHarness;
}

/** 换一套新的替身。keepStorage 为 true 时保留存储（模拟杀掉 App 再打开） */
export function resetHarness({ keepStorage = false } = {}): Harness {
  g.__playerHarness = create(keepStorage && g.__playerHarness ? g.__playerHarness.platform : createNodePlatform());
  return g.__playerHarness;
}

export function song(n: number, source: OnlineSource = 'kw', qualities: Quality[] = ['128k', '320k']): MusicInfoOnline {
  return {
    id: `${source}_${n}`,
    name: `歌${n}`,
    singer: '歌手',
    source,
    interval: '03:00',
    meta: {
      songId: String(n),
      albumName: '专辑',
      qualitys: qualities.map((type) => ({ type, size: null })),
      _qualitys: Object.fromEntries(qualities.map((q) => [q, { size: null }])),
    },
  } as MusicInfoOnline;
}

/** 等所有已经排队的 Promise 回调跑完 */
export async function settle(): Promise<void> {
  for (let i = 0; i < 5; i++) await new Promise((r) => setImmediate(r));
}

export { jest };
