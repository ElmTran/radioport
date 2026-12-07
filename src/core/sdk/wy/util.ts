/**
 * 网易云的公共工具：请求封装、音质解析、按 id 批量取歌曲详情。
 * 行为参考 lx wy/utils/index.js、musicSearch.js、musicDetail.js、songList.js，由 tests/sdk/replay.test.ts 差分。
 */
import type { Quality } from '../../types/music';
import { requestJson, type TypedResponse } from '../http';
import { formatPlayTime, formatSingerName, sizeFormate, type RawSong } from '../util';
import { eapi, weapi } from './crypto';

export const UA = 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/60.0.3112.90 Safari/537.36';

/** eapi 接口统一发到 eapi/batch，真正的接口路径写在加密内容里 */
export function eapiRequest(path: string, data: unknown): Promise<TypedResponse<any>> {
  return requestJson('http://interface.music.163.com/eapi/batch', {
    headers: { 'User-Agent': UA, origin: 'https://music.163.com' },
    form: eapi(path, data),
  });
}

// ---------------------------------------------------------------- 音质

type Qualities = Pick<RawSong, 'types' | '_types'>;
type SizeOf = (item: any, type: Quality) => string | null;

/** 网易云的接口只有这四种音质，spatial / hires 不在它的能力里（取不到时为 undefined） */
const SIZE_FIELD: Partial<Record<Quality, string>> = { flac24bit: 'hr', flac: 'sq', '320k': 'h', '128k': 'l' };

/** 文件大小从歌曲的 hr / sq / h / l 字段里取，没有就是 null */
export const sizeFromSong: SizeOf = (item, type) => {
  const field = SIZE_FIELD[type];
  const file = field ? item[field] : null;
  return file ? sizeFormate(file.size) : null;
};

/** 歌单详情接口：无损的大小不给（lx 写死 null），其余同上 */
export const sizeWithoutFlac: SizeOf = (item, type) => (type === 'flac' ? null : sizeFromSong(item, type));

/**
 * 有哪些音质看 privilege：maxBrLevel 为 hires 时有 24 位；maxbr 是最高码率，比它低的都有。
 * 结果从低到高排。
 */
export function parseQualities(item: any, privilege: any, sizeOf: SizeOf): Qualities {
  const list: Quality[] = [];
  if (privilege.maxBrLevel === 'hires') list.push('flac24bit');
  switch (privilege.maxbr) {
    case 999000:
      list.push('flac', '320k', '128k');
      break;
    case 320000:
      list.push('320k', '128k');
      break;
    case 192000:
    case 128000:
      list.push('128k');
      break;
  }
  const types: Qualities['types'] = [];
  const _types: Qualities['_types'] = {};
  for (const type of list.reverse()) {
    const size = sizeOf(item, type);
    types.push({ type, size });
    _types[type] = { size };
  }
  return { types, _types };
}

/** 歌手名直接用 、 连起来（不解 HTML 实体，空名字也保留，和 lx 的 getSinger 一致） */
export const joinSingers = (singers: any[] | undefined): string => (singers ?? []).map((s) => s.name).join('、');

// ---------------------------------------------------------------- 歌曲

type SongOptions = { sizeOf: SizeOf; singer: (ar: any[] | undefined) => string };

/** 歌曲详情、歌单详情里的歌。云盘歌曲（pc）的名字、歌手、专辑另外存 */
export function parseTrack(item: any, privilege: any, { sizeOf, singer }: SongOptions): RawSong {
  const base = {
    source: 'wy' as const,
    albumId: item.al?.id,
    interval: formatPlayTime(item.dt / 1000),
    songmid: item.id,
    ...parseQualities(item, privilege, sizeOf),
  };
  if (item.pc) {
    return { ...base, singer: item.pc.ar ?? '', name: item.pc.sn ?? '', albumName: item.pc.alb ?? '', img: item.al?.picUrl ?? '' };
  }
  return { ...base, singer: singer(item.ar), name: item.name ?? '', albumName: item.al?.name, img: item.al?.picUrl };
}

/** 每首歌按下标配 privilege，对不上再按 id 找；找不到的（没有版权信息）跳过 */
export function parseTracks(songs: any[], privileges: any[], options: SongOptions): RawSong[] {
  const out: RawSong[] = [];
  songs.forEach((item, index) => {
    let privilege = privileges[index];
    if (privilege?.id !== item.id) privilege = privileges.find((p) => p.id === item.id);
    if (privilege) out.push(parseTrack(item, privilege, options));
  });
  return out;
}

export const formatSingers = (ar: any[] | undefined): string => formatSingerName(ar, 'name');

/** 按 id 批量取歌曲详情（榜单、大歌单只给 id） */
export async function getSongDetails(ids: (string | number)[]): Promise<RawSong[]> {
  const { statusCode, body } = await requestJson('https://music.163.com/weapi/v3/song/detail', {
    headers: { 'User-Agent': UA, origin: 'https://music.163.com' },
    form: weapi({ c: `[${ids.map((id) => `{"id":${id}}`).join(',')}]`, ids: `[${ids.join(',')}]` }),
  });
  if (statusCode !== 200 || body.code !== 200) throw new Error('获取歌曲详情失败');
  return parseTracks(body.songs, body.privileges, { sizeOf: sizeFromSong, singer: joinSingers });
}
