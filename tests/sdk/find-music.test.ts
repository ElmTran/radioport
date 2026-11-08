/**
 * 换源匹配：对照 lx 的 findMusic 算出的结果（tests/fixtures/gen-find-music.mjs）。
 * 每个场景同时走两条路：纯排序 rankCandidates，以及带假平台的 findMusic（检查搜索词和失败处理）。
 */
import { describe, expect, it } from '@jest/globals';

import { toNewMusicInfo } from '@/core/music/convert';
import { findMusic, orderForSwap, rankCandidates, searchForSwap, toMatchTarget, VERSION_MARKERS } from '@/core/sdk/find-music';
import { allProviders } from '@/core/sdk/registry';
import type { MusicPage, MusicProvider } from '@/core/sdk/types';
import type { MusicInfo, MusicInfoOnline, OnlineSource } from '@/core/types/music';

import fixture from '../fixtures/find-music.json';

type Compact = [string, string, string | null, string];
type Case = {
  name: string;
  target: { name: string; singer: string; albumName: string; interval: string | null };
  sources: OnlineSource[];
  lists: (Compact[] | null)[];
  expected: [number, number, string, string][];
};
const cases = fixture.cases as Case[];

const toSong = (source: OnlineSource, [name, singer, interval, albumName]: Compact, i: number): MusicInfoOnline =>
  toNewMusicInfo({
    name,
    singer,
    source,
    songmid: `${source}${i}`,
    hash: source === 'kg' ? `H${i}` : undefined,
    interval,
    albumName,
    albumId: '',
    img: '',
    types: [{ type: '128k', size: null }],
    _types: { '128k': { size: null } },
  }) as MusicInfoOnline;

const build = (c: Case) => {
  const lists = c.lists.map((l, i) => l && l.map((s, j) => toSong(c.sources[i]!, s, j)));
  const expected = c.expected.map(([i, j, name, singer]) => ({ ...lists[i]![j]!, name, singer }));
  const original = toNewMusicInfo({ ...c.target, source: 'local', songmid: '/x.mp3', img: '' }) as MusicInfo;
  return { lists, expected, original };
};

describe('换源匹配和 lx 一致', () => {
  it('版本标记和 lx 的 versionChars 相同', () => {
    expect([...VERSION_MARKERS]).toEqual(fixture.versionChars);
  });

  it.each(cases.map((c) => [c.name, c] as const))('%s', async (_name, c) => {
    const { lists, expected, original } = build(c);
    const ok = lists.filter((l): l is MusicInfoOnline[] => l !== null);
    expect(rankCandidates(toMatchTarget(original), ok)).toEqual(expected);

    const keywords: string[] = [];
    const providers = c.sources.map(
      (source, i) =>
        ({
          source,
          search: async (keyword: string, page: number, limit?: number): Promise<MusicPage> => {
            keywords.push(`${keyword}|${page}|${limit}`);
            const list = lists[i];
            if (!list) throw new Error('搜索失败');
            return { list, total: list.length, page, limit: limit ?? 0, source };
          },
        }) as unknown as MusicProvider,
    );
    expect(await findMusic(original, { providers })).toEqual(expected);
    const keyword = `${c.target.name.trim()} ${c.target.singer || ''}`.trim();
    expect(keywords).toEqual(c.sources.map(() => `${keyword}|1|25`));
  });
});

describe('findMusic', () => {
  it('排除原歌曲所在的平台', async () => {
    const searched: string[] = [];
    const providers = (['kw', 'kg'] as OnlineSource[]).map(
      (source) =>
        ({
          source,
          search: async () => {
            searched.push(source);
            return { list: [], total: 0, page: 1, limit: 25, source };
          },
        }) as unknown as MusicProvider,
    );
    const original = toSong('kw', ['晴天', '周杰伦', '04:29', ''], 0);
    await findMusic(original, { providers });
    expect(searched).toEqual(['kg']);
  });

  it('默认平台网易云在前，同样匹配的候选先换到网易云', () => {
    expect(allProviders().map((p) => p.source)).toEqual(['wy', 'kw', 'kg', 'tx', 'mg']);
    const t = { name: '晴天', singer: '周杰伦', albumName: '', interval: '04:29' };
    const [first] = rankCandidates(t, [[toSong('wy', ['晴天', '周杰伦', '04:29', ''], 0)], [toSong('kw', ['晴天', '周杰伦', '04:29', ''], 1)]]);
    expect(first!.source).toBe('wy');
  });

  it('不修改搜索结果', () => {
    const song = toSong('kg', [' 晴天 ', '周杰伦', '04:29', ''], 0);
    const before = JSON.stringify(song);
    const [found] = rankCandidates({ name: '晴天', singer: '周杰伦', albumName: '', interval: '04:29' }, [[song]]);
    expect(found!.name).toBe('晴天');
    expect(JSON.stringify(song)).toBe(before);
  });
});

describe('手动换源的候选', () => {
  const original = toSong('kw', ['晴天', '周杰伦', '04:29', '叶惠美'], 0);
  const live = toSong('kg', ['晴天 (Live)', '周杰伦', '05:10', ''], 1);
  const same = toSong('kg', ['晴天', '周杰伦', '04:30', '叶惠美'], 2);
  const other = toSong('kg', ['晴天', '别人', '03:00', ''], 3);

  it('最像的那首挪到第一，其余保持原来的顺序', () => {
    expect(orderForSwap(original, [live, other, same])).toEqual({ list: [same, live, other], best: same.id });
  });

  it('没有像的时候 best 为 null，顺序不变', () => {
    expect(orderForSwap(original, [live, other])).toEqual({ list: [live, other], best: null });
  });

  it('同平台搜索时去掉原歌曲本身', () => {
    const again = toSong('kw', ['晴天', '周杰伦', '04:29', '叶惠美'], 9);
    expect(orderForSwap(original, [original, again]).list.map((m) => m.id)).toEqual([again.id]);
  });

  it('按"歌名 歌手"搜一页', async () => {
    const calls: string[] = [];
    const provider = {
      source: 'kg',
      search: async (keyword: string, page: number, limit?: number): Promise<MusicPage> => {
        calls.push(`${keyword}|${page}|${limit}`);
        return { list: [live, same], total: 2, page, limit: limit ?? 0, source: 'kg' };
      },
    } as unknown as MusicProvider;
    expect(await searchForSwap(original, provider)).toEqual({ list: [same, live], best: same.id });
    expect(calls).toEqual(['晴天 周杰伦|1|20']);
  });
});
