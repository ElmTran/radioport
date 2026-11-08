/**
 * 换源匹配：用"歌名 歌手"在其他平台搜索，挑出最像的那首，按匹配度排序。
 * 规则和 lx `musicSdk/index.js` 的 findMusic 一致，由 tests/sdk/find-music.test.ts 对照 lx 算的结果。
 *
 * 和 lx 的区别：不修改搜索结果；搜索和排序分开，排序是纯函数（rankCandidates）。
 */
import type { MusicInfo, MusicInfoOnline } from '../types/music';
import { allProviders } from './registry';
import type { MusicProvider } from './types';

/**
 * 版本标记：歌名里有没有这些词必须一致，否则"晴天"会匹配到"晴天（伴奏）"。
 * 都是小写，因为比较前歌名已转成小写。和 lx 的 versionChars.ts 相同，测试会核对。
 */
export const VERSION_MARKERS: readonly string[] = [
  // 伴奏、无人声
  'instrumental', 'inst', 'karaoke', 'backing track', 'minus one', 'minus vocal', 'no vocal', 'off vocal', 'vocal removed',
  '伴奏', '伴唱', '卡拉ok', '纯音乐', '无人声', '去人声', '消音', 'オフボーカル', 'インスト', '반주', '노래방',
  // 现场
  'live', 'concert', 'tour', 'festival', 'stage', 'session', '现场', '演唱会', '巡演', '音乐会', 'ライブ', '공연', '라이브',
  // 翻唱
  'cover', 'tribute', 'rendition', 'remake', '翻唱', '致敬', '改编', 'カバー', '커버',
  // 混音
  'remix', 'mix', 'club', 'dance', 'extended', 'house', 'edm', 'dj', 'dub', 'trap', '混音', '重混', '电音', 'リミックス', '리믹스',
  // 原声、不插电
  'acoustic', 'unplugged', 'stripped', '原声', '不插电', 'アコースティック', '어쿠스틱',
  // 小样
  'demo', '小样', '试听', 'デモ', '데모',
  // 变速
  'slowed', 'slowed reverb', 'sped up', 'speed up', 'nightcore', '慢速', '加速', '变速', 'ナイトコア',
  // 乐器版
  'piano', 'guitar', 'orchestra', 'symphony', 'violin', '钢琴', '吉他', '管弦乐', '小提琴', 'ピアノ', 'ギター', '피아노', '기타',
]; // prettier-ignore

/** 匹配要用的四个字段，原歌曲和候选歌曲都转成这个形状 */
export type MatchTarget = { name: string; singer: string; albumName: string; interval: string | null };

type Keys = { name: string; singer: string; album: string; seconds: number };

const SINGER_SEPARATORS = /、|&|;|；|\/|,|，|\|/;
const NOISE = /\s|'|\.|,|，|&|"|、|\(|\)|（|）|`|~|-|<|>|\||\/|\]|\[|!|！/g;

/** 多个歌手按字母排序后用、连接，这样"A、B"和"B&A"能对上 */
const sortSingers = (singer: string): string =>
  SINGER_SEPARATORS.test(singer)
    ? singer
        .split(SINGER_SEPARATORS)
        .sort((a, b) => a.localeCompare(b))
        .join('、')
    : singer;

const clean = (s: string): string => s.replace(NOISE, '').toLowerCase();

/** mm:ss 或 h:mm:ss → 秒。无法解析的（比如 --/--）得到 NaN，比较时当作未知 */
function toSeconds(interval: string | null): number {
  if (!interval) return 0;
  let total = 0;
  let unit = 1;
  for (const part of interval.split(':').reverse()) {
    total += parseInt(part, 10) * unit;
    unit *= 60;
  }
  return total;
}

const keysOf = (m: MatchTarget): Keys => ({
  name: clean(m.name ?? ''),
  singer: clean(sortSingers(m.singer ?? '')),
  album: clean(m.albumName ?? ''),
  seconds: toSeconds(m.interval),
});

const str = (v: unknown): string => (typeof v === 'string' ? v.trim() : '');

/** 没有时长时用空字符串（lx 的 getOtherSource 也是这样传的），这样不会和时长同样为 null 的候选算作"时长相同" */
export const toMatchTarget = (m: MusicInfo): MatchTarget => ({
  name: m.name,
  singer: m.singer,
  albumName: m.meta.albumName,
  interval: m.interval ?? '',
});

type Candidate = { music: MusicInfoOnline; keys: Keys };

/** 从一个平台的搜索结果里挑出最像的一首，没有就返回 null */
function pickFromList(target: Keys, list: MusicInfoOnline[]): Candidate | null {
  // 时长：任一方未知（0 或 NaN）时视为一致；相差 5 秒以内算同一首
  const sameDuration = (s: number) => Math.abs((target.seconds || s) - (s || target.seconds)) <= 5;
  const sameVersion = (name: string) => VERSION_MARKERS.every((c) => name.includes(c) === target.name.includes(c));
  const nameIncludes = (name: string) => (target.name.includes(name) || name.includes(target.name)) && sameVersion(name);
  const singerIncludes = (singer: string) => (target.singer ? target.singer.includes(singer) || singer.includes(target.singer) : true);
  const sameAlbum = (album: string) => (target.album ? target.album === album : true);

  const candidates: Candidate[] = [];
  for (const raw of list) {
    // lx 会先去掉歌名和歌手首尾的空白，返回的歌曲也是去过空白的
    const music = { ...raw, name: str(raw.name), singer: str(raw.singer) } as MusicInfoOnline;
    const keys = keysOf({ name: music.name, singer: music.singer, albumName: String(raw.meta.albumName ?? ''), interval: raw.interval });
    if (!sameDuration(keys.seconds)) continue;
    // 1. 歌名完全一致，歌手互相包含
    if (keys.name === target.name && singerIncludes(keys.singer)) return { music, keys };
    candidates.push({ music, keys });
  }
  // 2. 歌手完全一致，歌名互相包含且版本一致
  const bySinger = candidates.find((c) => c.keys.singer === target.singer && nameIncludes(c.keys.name));
  if (bySinger) return bySinger;
  // 3. 专辑一致（原歌曲没有专辑时不限），歌手、歌名互相包含
  return candidates.find((c) => sameAlbum(c.keys.album) && singerIncludes(c.keys.singer) && nameIncludes(c.keys.name)) ?? null;
}

/**
 * 每个平台挑一首，再按匹配程度分档排序；同档内保持平台顺序。
 * lists 的顺序就是平台顺序。
 */
export function rankCandidates(original: MatchTarget, lists: MusicInfoOnline[][]): MusicInfoOnline[] {
  const t = keysOf(original);
  const interval = original.interval;
  let rest = lists.map((list) => pickFromList(t, list)).filter((c): c is Candidate => c !== null);

  const tiers: ((c: Candidate) => boolean)[] = [
    (c) => c.keys.singer === t.singer && c.keys.name === t.name && c.music.interval === interval,
    (c) => c.keys.name === t.name && c.keys.singer === t.singer && c.keys.album === t.album,
    (c) => c.keys.singer === t.singer && c.keys.name === t.name,
    (c) => c.keys.name === t.name && c.music.interval === interval,
    (c) => c.keys.singer === t.singer && c.music.interval === interval,
    (c) => c.music.interval === interval,
    (c) => c.keys.name === t.name,
    (c) => c.keys.singer === t.singer,
    (c) => c.keys.album === t.album,
  ];
  const ranked: MusicInfoOnline[] = [];
  for (const inTier of tiers) {
    ranked.push(...rest.filter(inTier).map((c) => c.music));
    rest = rest.filter((c) => !inTier(c));
  }
  ranked.push(...rest.map((c) => c.music));
  return ranked;
}

export type FindMusicOptions = {
  /** 默认是全部平台；原歌曲所在的平台总会被排除 */
  providers?: MusicProvider[];
  /** 每个平台取多少条搜索结果，默认 25 */
  limit?: number;
};

/** 找同一首歌用的搜索词："歌名 歌手" */
const keywordOf = (music: MusicInfo): string => `${str(music.name)} ${music.singer || ''}`.trim();

/** 在其他平台找同一首歌。某个平台搜索失败不影响其他平台 */
export async function findMusic(music: MusicInfo, { providers = allProviders(), limit = 25 }: FindMusicOptions = {}): Promise<MusicInfoOnline[]> {
  const keyword = keywordOf(music);
  const lists = await Promise.all(
    providers
      .filter((p) => p.source !== music.source)
      .map((p) =>
        p.search(keyword, 1, limit).then(
          (page) => page.list,
          () => null,
        ),
      ),
  );
  return rankCandidates(
    toMatchTarget(music),
    lists.filter((l): l is MusicInfoOnline[] => l !== null),
  );
}

/** 手动换源时一个平台的候选。best 是按 findMusic 的规则挑出的最像的那首，没有像的为 null */
export type SwapOptions = { list: MusicInfoOnline[]; best: string | null };

/** 手动换源：去掉原歌曲本身，最像的那首挪到第一，其余保持平台给的顺序 */
export function orderForSwap(music: MusicInfo, list: MusicInfoOnline[]): SwapOptions {
  const rest = list.filter((m) => m.id !== music.id);
  const best = rankCandidates(toMatchTarget(music), [rest])[0]?.id ?? null;
  const i = best === null ? -1 : rest.findIndex((m) => m.id === best);
  if (i <= 0) return { list: rest, best };
  return { list: [rest[i] as MusicInfoOnline, ...rest.slice(0, i), ...rest.slice(i + 1)], best };
}

/** 手动换源：在一个平台上按"歌名 歌手"搜索。原平台也可以搜，可能有同一首的其他版本 */
export async function searchForSwap(music: MusicInfo, provider: MusicProvider, limit = 20): Promise<SwapOptions> {
  const page = await provider.search(keywordOf(music), 1, limit);
  return orderForSwap(music, page.list);
}
