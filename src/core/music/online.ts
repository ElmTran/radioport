/**
 * 取链、歌词、封面，以及失败时的换源。行为参考 lx `src/core/music/online.ts`、`utils.ts`。
 *
 * 依赖都从构造参数注入（音源、缓存、设置、曲库 SDK），这样能在 Node 里用假的依赖测试。
 *
 * 和 lx 的区别：
 * - 换源找到的歌词也给原歌曲缓存一份（lx 只缓存找到的那首），下次不用再走一遍换源；
 * - 封面接口返回空时也换源（lx 只在请求出错时换源）；封面会缓存；
 * - "请求过多"的判断除了 lx 的"服务器繁忙"，还认"请求过多"和 429。
 */
import { getPlatform } from '../platform';
import { findMusic as defaultFindMusic } from '../sdk/find-music';
import { getProvider as defaultGetProvider } from '../sdk/registry';
import type { MusicProvider } from '../sdk/types';
import type { SourceHost } from '../source/host';
import type { LyricInfo, MusicInfo, MusicInfoOnline, OnlineSource, Quality } from '../types/music';
import { pickQuality } from '../player/logic';
import { toOldMusicInfo, type OldMusicInfo } from './convert';

/** 当前生效的音源脚本，取链只走它 */
export type UrlSource = {
  /** 音源对这个平台支持的音质；音源不可用或不支持这个平台时返回 undefined */
  qualities(source: OnlineSource): readonly string[] | undefined;
  getMusicUrl(source: OnlineSource, music: OldMusicInfo, quality: Quality): Promise<string>;
};

export type CacheStore = {
  cacheGet(kind: string, key: string): string | undefined;
  cacheSet(kind: string, key: string, value: string, ttlMs?: number): void;
};

export type OnlineSettings = {
  /** 某个平台的首选音质。各平台支持的音质不同，所以按平台取 */
  quality: (source: OnlineSource) => Quality;
  /** 是否允许自动换源 */
  allowFallback: boolean;
};

export type OnlineDeps = {
  source: () => UrlSource | null;
  cache: CacheStore;
  settings: () => OnlineSettings;
  getProvider?: (source: OnlineSource) => MusicProvider;
  findMusic?: (music: MusicInfo) => Promise<MusicInfoOnline[]>;
};

export type FetchOptions = {
  /** true 时跳过缓存（播放失败后刷新链接） */
  refresh?: boolean;
  /** 开始换源时调用；candidate 为 undefined 表示正在搜索其他平台。界面用来显示"正在换源" */
  onFallback?: (candidate?: MusicInfoOnline) => void;
  /** true 时只试原平台，失败不换源（列表里批量补封面用，免得每行都去其他平台搜一遍） */
  noFallback?: boolean;
};

/** 结果来自哪首歌：换源成功时 music 是其他平台的那首，界面据此提示"已从酷狗获取" */
export type UrlResult = { url: string; quality: Quality; music: MusicInfoOnline; fromCache: boolean };
export type LyricResult = { lyric: LyricInfo; music: MusicInfoOnline; fromCache: boolean };
export type PicResult = { url: string; music: MusicInfoOnline; fromCache: boolean };

export class FallbackFailedError extends Error {
  constructor() {
    super('自动换源失败，可以长按这首歌手动换源');
    this.name = 'FallbackFailedError';
  }
}

/** 音源说"请求过多"时不换源：换了也是同一个音源，只会更忙 */
export function isTooManyRequests(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err);
  return /服务器繁忙|请求过多|too many requests|\b429\b/i.test(msg);
}

const HAS_TIME_TAG = /\[\d{1,2}:.*\d{1,4}\]/;
const OTHER_SOURCE_TIMEOUT = 12_000;
const OTHER_SOURCE_CACHE_SIZE = 20;

const urlKey = (m: MusicInfoOnline, q: Quality) => `${m.id}_${q}`;

/** 把音源宿主包装成 UrlSource */
export function hostUrlSource(host: SourceHost): UrlSource {
  return {
    qualities(source) {
      const s = host.getStatus();
      if (s.state !== 'ready') return undefined;
      const info = s.sources[source];
      return info?.actions.includes('musicUrl') ? info.qualitys : undefined;
    },
    getMusicUrl: (source, music, quality) => host.getMusicUrl(source, music, quality),
  };
}

export class OnlineMusic {
  private readonly getProvider: (source: OnlineSource) => MusicProvider;
  private readonly findMusic: (music: MusicInfo) => Promise<MusicInfoOnline[]>;
  private readonly otherSources = new Map<string, MusicInfoOnline[]>();
  private readonly otherSourcesPending = new Map<string, Promise<MusicInfoOnline[]>>();

  constructor(private readonly deps: OnlineDeps) {
    this.getProvider = deps.getProvider ?? defaultGetProvider;
    this.findMusic = deps.findMusic ?? ((m) => defaultFindMusic(m));
  }

  // ---------------------------------------------------------------- 换源候选

  /** 其他平台上的同一首歌，按匹配度排序。同一首歌并发调用只搜一次，结果留在内存里 */
  getOtherSources(music: MusicInfo): Promise<MusicInfoOnline[]> {
    const key = `${music.source}_${music.id}`;
    const cached = this.otherSources.get(key);
    if (cached) return Promise.resolve(cached);
    const pending = this.otherSourcesPending.get(key);
    if (pending) return pending;

    const timer = getPlatform().timer;
    const task = new Promise<MusicInfoOnline[]>((resolve, reject) => {
      const handle = timer.setTimeout(() => reject(new Error('换源搜索超时')), OTHER_SOURCE_TIMEOUT);
      this.findMusic(music).then(
        (list) => {
          timer.clearTimeout(handle);
          if (this.otherSources.size >= OTHER_SOURCE_CACHE_SIZE) {
            this.otherSources.delete(this.otherSources.keys().next().value as string);
          }
          this.otherSources.set(key, list);
          resolve(list);
        },
        (e) => {
          timer.clearTimeout(handle);
          reject(e);
        },
      );
    }).finally(() => this.otherSourcesPending.delete(key));
    this.otherSourcesPending.set(key, task);
    return task;
  }

  /**
   * 换源的公共流程：原歌曲失败后，按匹配度依次试其他平台，每个平台只试一次。
   * - accept 为 false 的候选跳过（比如音源不支持这个平台），但这个平台也算试过了（和 lx 一致）
   * - attempt 抛错表示这首失败，继续下一首；stop(err) 为 true 的错误直接抛出
   */
  private async fallback<T>(
    music: MusicInfoOnline,
    err: unknown,
    opts: FetchOptions,
    { accept = () => true, attempt, stop = () => false }: {
      accept?: (candidate: MusicInfoOnline) => boolean;
      attempt: (candidate: MusicInfoOnline) => Promise<T>;
      stop?: (err: unknown) => boolean;
    },
  ): Promise<T> {
    if (!this.deps.settings().allowFallback) throw err;
    opts.onFallback?.();
    const candidates = await this.getOtherSources(music);
    if (!candidates.length) throw err;

    const tried = new Set<OnlineSource>([music.source]);
    for (const candidate of candidates) {
      if (tried.has(candidate.source)) continue;
      tried.add(candidate.source);
      if (!accept(candidate)) continue;
      try {
        opts.onFallback?.(candidate);
        return await attempt(candidate);
      } catch (e) {
        if (stop(e)) throw e;
        getPlatform().log('warn', '换源失败', candidate.source, candidate.name, e);
      }
    }
    throw new FallbackFailedError();
  }

  // ---------------------------------------------------------------- 播放链接

  /**
   * 选音质 → 查缓存 → 调音源 → 失败时换源 → 缓存。
   * quality 不给时按设置的首选音质和歌曲、音源支持的音质算。
   */
  async getMusicUrl(music: MusicInfoOnline, opts: FetchOptions & { quality?: Quality } = {}): Promise<UrlResult> {
    const source = this.deps.source();
    if (!source) throw new Error('还没有可用的音源');
    const qualityFor = (m: MusicInfoOnline): Quality =>
      opts.quality ?? pickQuality(this.deps.settings().quality(m.source), m.meta._qualitys, source.qualities(m.source));

    const quality = qualityFor(music);
    const cached = this.deps.cache.cacheGet('url', urlKey(music, quality));
    if (cached && !opts.refresh) return { url: cached, quality, music, fromCache: true };

    let result: UrlResult;
    try {
      const url = await source.getMusicUrl(music.source, toOldMusicInfo(music), quality);
      result = { url, quality, music, fromCache: false };
    } catch (err) {
      if (isTooManyRequests(err)) throw err;
      result = await this.fallback(music, err, opts, {
        // 音源不支持这个平台，或者这首没有需要的音质：跳过
        accept: (candidate) => !!source.qualities(candidate.source) && !!candidate.meta._qualitys[qualityFor(candidate)],
        attempt: async (candidate) => {
          const q = qualityFor(candidate);
          const hit = this.deps.cache.cacheGet('url', urlKey(candidate, q));
          if (hit && !opts.refresh) return { url: hit, quality: q, music: candidate, fromCache: true };
          const url = await source.getMusicUrl(candidate.source, toOldMusicInfo(candidate), q);
          return { url, quality: q, music: candidate, fromCache: false };
        },
        stop: isTooManyRequests,
      });
    }

    if (result.music.id !== music.id && !result.fromCache) this.deps.cache.cacheSet('url', urlKey(result.music, result.quality), result.url);
    this.deps.cache.cacheSet('url', urlKey(music, result.quality), result.url);
    return result;
  }

  // ---------------------------------------------------------------- 歌词

  private cachedLyric(music: MusicInfoOnline): LyricInfo | null {
    const raw = this.deps.cache.cacheGet('lyric', music.id);
    if (!raw) return null;
    try {
      const lyric = JSON.parse(raw) as LyricInfo;
      return HAS_TIME_TAG.test(lyric.lyric) ? lyric : null;
    } catch {
      return null;
    }
  }

  private async fetchLyric(music: MusicInfoOnline): Promise<LyricInfo> {
    const lyric = await this.getProvider(music.source).getLyric(music);
    if (!HAS_TIME_TAG.test(lyric.lyric)) throw new Error('歌词里没有时间标签');
    return lyric;
  }

  /** 取不到时抛错，界面显示"暂无歌词" */
  async getLyric(music: MusicInfoOnline, opts: FetchOptions = {}): Promise<LyricResult> {
    if (!opts.refresh) {
      const cached = this.cachedLyric(music);
      if (cached) return { lyric: cached, music, fromCache: true };
    }

    let result: LyricResult;
    try {
      result = { lyric: await this.fetchLyric(music), music, fromCache: false };
    } catch (err) {
      result = await this.fallback(music, err, opts, {
        attempt: async (candidate) => {
          const hit = opts.refresh ? null : this.cachedLyric(candidate);
          if (hit) return { lyric: hit, music: candidate, fromCache: true };
          return { lyric: await this.fetchLyric(candidate), music: candidate, fromCache: false };
        },
      });
    }

    const json = JSON.stringify(result.lyric);
    if (!result.fromCache) this.deps.cache.cacheSet('lyric', result.music.id, json);
    if (result.music.id !== music.id) this.deps.cache.cacheSet('lyric', music.id, json);
    return result;
  }

  // ---------------------------------------------------------------- 封面

  private async fetchPic(music: MusicInfoOnline): Promise<string> {
    const url = await this.getProvider(music.source).getPic(music);
    if (!url) throw new Error('没有封面');
    return url;
  }

  /** 歌曲自带封面时直接用。调用方拿到结果后可以把 url 写回列表里的歌曲 */
  async getPic(music: MusicInfoOnline, opts: FetchOptions = {}): Promise<PicResult> {
    if (!opts.refresh) {
      const own = music.meta.picUrl || this.deps.cache.cacheGet('pic', music.id);
      if (own) return { url: own, music, fromCache: true };
    }

    let result: PicResult;
    try {
      result = { url: await this.fetchPic(music), music, fromCache: false };
    } catch (err) {
      if (opts.noFallback) throw err;
      result = await this.fallback(music, err, opts, {
        attempt: async (candidate) => {
          if (candidate.meta.picUrl && !opts.refresh) return { url: candidate.meta.picUrl, music: candidate, fromCache: true };
          return { url: await this.fetchPic(candidate), music: candidate, fromCache: false };
        },
      });
    }
    this.deps.cache.cacheSet('pic', music.id, result.url);
    return result;
  }
}
