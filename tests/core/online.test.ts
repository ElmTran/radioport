/**
 * 取链、歌词、封面和换源（PRD §5）。依赖全部是假的：音源、曲库、换源搜索、缓存。
 */
import { beforeEach, describe, expect, it, jest } from '@jest/globals';

import { toNewMusicInfo } from '@/core/music/convert';
import { FallbackFailedError, hostUrlSource, isTooManyRequests, OnlineMusic, type OnlineDeps, type UrlSource } from '@/core/music/online';
import { setPlatform } from '@/core/platform';
import type { MusicProvider } from '@/core/sdk/types';
import type { SourceHost } from '@/core/source/host';
import type { LyricInfo, MusicInfoOnline, OnlineSource, Quality } from '@/core/types/music';

import { createNodePlatform } from '../support/node-platform';

const song = (source: OnlineSource, id: string, qualities: Quality[] = ['128k', '320k', 'flac'], picUrl = ''): MusicInfoOnline =>
  toNewMusicInfo({
    name: '晴天',
    singer: '周杰伦',
    source,
    songmid: id,
    hash: source === 'kg' ? `H${id}` : undefined,
    interval: '04:29',
    albumName: '叶惠美',
    albumId: '',
    img: picUrl,
    types: qualities.map((type) => ({ type, size: null })),
    _types: Object.fromEntries(qualities.map((q) => [q, { size: null }])),
  }) as MusicInfoOnline;

const ORIGINAL = song('kw', '1');
const LYRIC: LyricInfo = { lyric: '[00:01.00]第一句', tlyric: '', lxlyric: '' };

function memoryCache() {
  const map = new Map<string, string>();
  return {
    map,
    cacheGet: (kind: string, key: string) => map.get(`${kind}:${key}`),
    cacheSet: (kind: string, key: string, value: string) => void map.set(`${kind}:${key}`, value),
  };
}

type Setup = {
  /** 每个平台的取链结果；函数可以抛错 */
  urls?: Partial<Record<OnlineSource, (quality: Quality) => string>>;
  supported?: Partial<Record<OnlineSource, string[]>>;
  candidates?: MusicInfoOnline[];
  lyrics?: Partial<Record<OnlineSource, () => LyricInfo>>;
  pics?: Partial<Record<OnlineSource, () => string | null>>;
  allowFallback?: boolean;
  quality?: Quality;
};

function setup(s: Setup = {}) {
  const cache = memoryCache();
  const calls: string[] = [];
  const supported = s.supported ?? { kw: ['128k', '320k', 'flac'], kg: ['128k', '320k'], tx: ['128k', '320k', 'flac'], wy: ['128k'] };
  const source: UrlSource = {
    qualities: (src) => supported[src],
    getMusicUrl: async (src, old, quality) => {
      calls.push(`url ${src} ${old.songmid} ${quality}`);
      const fn = s.urls?.[src];
      if (!fn) throw new Error(`${src} 取链失败`);
      return fn(quality);
    },
  };
  const provider = (src: OnlineSource) =>
    ({
      source: src,
      getLyric: async (m: MusicInfoOnline) => {
        calls.push(`lyric ${m.id}`);
        const fn = s.lyrics?.[src];
        if (!fn) throw new Error('没有歌词');
        return fn();
      },
      getPic: async (m: MusicInfoOnline) => {
        calls.push(`pic ${m.id}`);
        const fn = s.pics?.[src];
        if (!fn) throw new Error('没有封面');
        return fn();
      },
    }) as unknown as MusicProvider;
  const findMusic = jest.fn(async () => {
    calls.push('find');
    return s.candidates ?? [];
  });
  const deps: OnlineDeps = {
    source: () => source,
    cache,
    settings: () => ({ quality: s.quality ?? 'flac', allowFallback: s.allowFallback ?? true }),
    getProvider: provider,
    findMusic,
  };
  return { online: new OnlineMusic(deps), deps, cache, calls, findMusic };
}

beforeEach(() => {
  setPlatform(createNodePlatform());
});

describe('取链', () => {
  it('按首选音质、歌曲音质、音源支持的音质选；成功后缓存', async () => {
    const { online, cache, calls } = setup({ urls: { kw: (q) => `http://kw/${q}` } });
    const r = await online.getMusicUrl(ORIGINAL);
    expect(r).toEqual({ url: 'http://kw/flac', quality: 'flac', music: ORIGINAL, fromCache: false });
    expect(cache.map.get('url:kw_1_flac')).toBe('http://kw/flac');

    expect((await online.getMusicUrl(ORIGINAL)).fromCache).toBe(true);
    expect(calls).toEqual(['url kw 1 flac']);
  });

  it('refresh 时跳过缓存', async () => {
    const { online, calls } = setup({ urls: { kw: (q) => `http://kw/${q}` } });
    await online.getMusicUrl(ORIGINAL);
    await online.getMusicUrl(ORIGINAL, { refresh: true });
    expect(calls).toEqual(['url kw 1 flac', 'url kw 1 flac']);
  });

  it('refresh 时换源也跳过候选歌曲的缓存（播放失败后刷新链接，PRD F4）', async () => {
    const { online, cache, calls } = setup({ urls: { kg: (q) => `http://kg/new/${q}` }, candidates: [song('kg', '4')] });
    cache.cacheSet('url', 'kw_1_flac', 'http://kw/expired');
    cache.cacheSet('url', '4_H4_320k', 'http://kg/expired');
    const r = await online.getMusicUrl(ORIGINAL, { refresh: true });
    expect(r).toMatchObject({ url: 'http://kg/new/320k', fromCache: false });
    expect(calls).toEqual(['url kw 1 flac', 'find', 'url kg 4 320k']);
    // 新链接写回缓存，覆盖过期的
    expect(cache.map.get('url:4_H4_320k')).toBe('http://kg/new/320k');
    expect(cache.map.get('url:kw_1_320k')).toBe('http://kg/new/320k');
  });

  it('指定音质时不再挑选', async () => {
    const { online } = setup({ urls: { kw: (q) => `http://kw/${q}` } });
    expect((await online.getMusicUrl(ORIGINAL, { quality: '128k' })).quality).toBe('128k');
  });

  it('失败后换源：每个平台只试一次，跳过音源不支持的平台和没有所需音质的歌', async () => {
    const { online, cache, calls } = setup({
      urls: { tx: (q) => `http://tx/${q}` },
      supported: { kw: ['128k', '320k', 'flac'], kg: ['128k', '320k'], tx: ['128k', '320k', 'flac'] },
      candidates: [song('kw', '2'), song('wy', '3'), song('kg', '4'), song('kg', '5'), song('tx', '6', ['128k']), song('tx', '7')],
    });
    const onFallback = jest.fn();
    const r = await online.getMusicUrl(ORIGINAL, { onFallback });
    // kw 是原平台，跳过；wy 音源不支持；kg 取链失败；第二首 kg 不再试；tx 的这首只有 128k，按首选音质算出来就是 128k
    expect(calls).toEqual(['url kw 1 flac', 'find', 'url kg 4 320k', 'url tx 6 128k']);
    expect(r).toMatchObject({ url: 'http://tx/128k', quality: '128k', fromCache: false });
    expect(r.music.id).toBe('tx_6');
    expect(onFallback.mock.calls.map((c) => (c[0] as MusicInfoOnline | undefined)?.id)).toEqual([undefined, '4_H4', 'tx_6']);
    // 原歌曲和找到的歌都缓存
    expect(cache.map.get('url:tx_6_128k')).toBe('http://tx/128k');
    expect(cache.map.get('url:kw_1_128k')).toBe('http://tx/128k');
  });

  it('候选歌曲有缓存时直接用，不调音源', async () => {
    const { online, cache, calls } = setup({ candidates: [song('kg', '4')] });
    cache.cacheSet('url', '4_H4_320k', 'http://cached');
    const r = await online.getMusicUrl(ORIGINAL);
    expect(r).toMatchObject({ url: 'http://cached', fromCache: true });
    expect(calls).toEqual(['url kw 1 flac', 'find']);
    expect(cache.map.get('url:kw_1_320k')).toBe('http://cached');
  });

  it('不允许换源时直接抛原来的错', async () => {
    const { online, calls } = setup({ allowFallback: false, candidates: [song('kg', '4')] });
    await expect(online.getMusicUrl(ORIGINAL)).rejects.toThrow('kw 取链失败');
    expect(calls).toEqual(['url kw 1 flac']);
  });

  it('请求过多时不换源', async () => {
    const { online, calls } = setup({
      urls: {
        kw: () => {
          throw new Error('服务器繁忙');
        },
      },
      candidates: [song('kg', '4')],
    });
    await expect(online.getMusicUrl(ORIGINAL)).rejects.toThrow('服务器繁忙');
    expect(calls).toEqual(['url kw 1 flac']);
  });

  it('换源过程中遇到请求过多就停下', async () => {
    const { online, calls } = setup({
      urls: {
        kg: () => {
          throw new Error('请求过多，请稍后再试');
        },
        tx: () => 'http://tx',
      },
      candidates: [song('kg', '4'), song('tx', '7')],
    });
    await expect(online.getMusicUrl(ORIGINAL)).rejects.toThrow('请求过多');
    expect(calls).toEqual(['url kw 1 flac', 'find', 'url kg 4 320k']);
  });

  it('没有候选时抛原来的错；候选都失败时抛 FallbackFailedError', async () => {
    await expect(setup().online.getMusicUrl(ORIGINAL)).rejects.toThrow('kw 取链失败');
    await expect(setup({ candidates: [song('kg', '4')] }).online.getMusicUrl(ORIGINAL)).rejects.toBeInstanceOf(FallbackFailedError);
  });

  it('没有音源时报错', async () => {
    const { deps } = setup();
    const o = new OnlineMusic({ ...deps, source: () => null });
    await expect(o.getMusicUrl(ORIGINAL)).rejects.toThrow('还没有可用的音源');
  });
});

describe('换源候选', () => {
  it('同一首歌并发只搜一次，之后用内存里的结果', async () => {
    const { online, findMusic } = setup({ candidates: [song('kg', '4')] });
    const [a, b] = await Promise.all([online.getOtherSources(ORIGINAL), online.getOtherSources(ORIGINAL)]);
    expect(a).toBe(b);
    await online.getOtherSources(ORIGINAL);
    expect(findMusic).toHaveBeenCalledTimes(1);
  });

  it('12 秒没搜完就超时', async () => {
    let fire: (() => void) | undefined;
    setPlatform(
      createNodePlatform({
        timer: {
          setTimeout: (fn) => {
            fire = fn;
            return 1;
          },
          clearTimeout: () => {},
        },
      }),
    );
    const cache = memoryCache();
    const online = new OnlineMusic({
      source: () => null,
      cache,
      settings: () => ({ quality: '320k', allowFallback: true }),
      findMusic: () => new Promise(() => {}),
    });
    const p = online.getOtherSources(ORIGINAL);
    fire!();
    await expect(p).rejects.toThrow('超时');
  });
});

describe('歌词', () => {
  it('取到后缓存；没有时间标签的算失败并换源；换源结果也给原歌曲缓存', async () => {
    const { online, cache, calls } = setup({
      lyrics: { kw: () => ({ lyric: '纯文本' }), kg: () => LYRIC },
      candidates: [song('kg', '4')],
    });
    const r = await online.getLyric(ORIGINAL);
    expect(r.lyric).toEqual(LYRIC);
    expect(r.music.source).toBe('kg');
    expect(calls).toEqual(['lyric kw_1', 'find', 'lyric 4_H4']);
    expect(JSON.parse(cache.map.get('lyric:kw_1')!)).toEqual(LYRIC);
    expect(JSON.parse(cache.map.get('lyric:4_H4')!)).toEqual(LYRIC);

    expect((await online.getLyric(ORIGINAL)).fromCache).toBe(true);
    expect(calls).toHaveLength(3);
  });

  it('坏的缓存当作没有', async () => {
    const { online, cache } = setup({ lyrics: { kw: () => LYRIC } });
    cache.cacheSet('lyric', 'kw_1', '{坏');
    expect((await online.getLyric(ORIGINAL)).fromCache).toBe(false);
  });
});

describe('封面', () => {
  it('歌曲自带封面时直接用', async () => {
    const { online, calls } = setup();
    const r = await online.getPic(song('kw', '9', ['128k'], 'http://own.jpg'));
    expect(r).toMatchObject({ url: 'http://own.jpg', fromCache: true });
    expect(calls).toEqual([]);
  });

  it('接口返回空时换源，优先用候选自带的封面；结果缓存', async () => {
    const { online, cache, calls } = setup({ pics: { kw: () => null }, candidates: [song('kg', '4', ['128k'], 'http://kg.jpg')] });
    const r = await online.getPic(ORIGINAL);
    expect(r).toMatchObject({ url: 'http://kg.jpg', fromCache: true });
    expect(calls).toEqual(['pic kw_1', 'find']);
    expect(cache.map.get('pic:kw_1')).toBe('http://kg.jpg');
    expect((await online.getPic(ORIGINAL)).url).toBe('http://kg.jpg');
    expect(calls).toHaveLength(2);
  });
});

describe('工具', () => {
  it('isTooManyRequests', () => {
    expect(isTooManyRequests(new Error('服务器繁忙'))).toBe(true);
    expect(isTooManyRequests(new Error('HTTP 429'))).toBe(true);
    expect(isTooManyRequests(new Error('Too Many Requests'))).toBe(true);
    expect(isTooManyRequests(new Error('取链失败'))).toBe(false);
    expect(isTooManyRequests(new Error('id 4290'))).toBe(false);
  });

  it('hostUrlSource 只在音源就绪且支持 musicUrl 时给出音质', () => {
    let status: unknown = { state: 'initing' };
    const host = { getStatus: () => status, getMusicUrl: jest.fn(async () => 'u') } as unknown as SourceHost;
    const s = hostUrlSource(host);
    expect(s.qualities('kw')).toBeUndefined();
    status = {
      state: 'ready',
      sources: { kw: { type: 'music', actions: ['musicUrl'], qualitys: ['128k'] }, kg: { type: 'music', actions: [], qualitys: ['128k'] } },
    };
    expect(s.qualities('kw')).toEqual(['128k']);
    expect(s.qualities('kg')).toBeUndefined();
    expect(s.qualities('tx')).toBeUndefined();
  });
});
