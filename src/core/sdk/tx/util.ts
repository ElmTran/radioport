/**
 * QQ 音乐的公共工具：请求签名、歌曲解析。
 * 行为参考 lx tx/utils/、musicSearch.js、leaderboard.js、songList.js 的 handleResult/filterData，
 * 由 tests/sdk/replay.test.ts 差分。
 */
import { getPlatform } from '../../platform';
import type { Quality } from '../../types/music';
import { bytesToBase64 } from '../../util/bytes';
import { requestJson, type TypedResponse } from '../http';
import { formatPlayTime, formatSingerName, sizeFormate, type RawSong } from '../util';

/** lx 判断返回码用的是 `code != 0`。这里写成等价的严格比较（null、undefined 都不算 0） */
export const isZero = (v: unknown): boolean => v != null && Number(v) === 0;

// ---------------------------------------------------------------- zzc 签名

const PART_1 = [23, 14, 6, 36, 16, 40, 7, 19];
const PART_2 = [16, 1, 32, 12, 19, 27, 8, 5];
const SCRAMBLE = [89, 39, 179, 150, 218, 82, 58, 252, 177, 52, 186, 123, 120, 64, 242, 133, 143, 161, 121, 179];

/**
 * musics.fcg 接口要的签名：sha1(请求体) 里按固定下标挑 16 个字符，
 * 中间夹一段"sha1 字节和固定表异或后的 base64（去掉 /+=）"。
 */
export function zzcSign(text: string): string {
  const hash = getPlatform().crypto.sha1(text);
  const pick = (indexes: number[]) => indexes.map((i) => hash[i]).join('');
  const scrambled = new Uint8Array(SCRAMBLE.map((v, i) => v ^ parseInt(hash.slice(i * 2, i * 2 + 2), 16)));
  const b64 = bytesToBase64(scrambled).replace(/[\\/+=]/g, '');
  return `zzc${pick(PART_1)}${b64}${pick(PART_2)}`.toLowerCase();
}

/** 带签名的 musics.fcg 请求。签名算的是 JSON 文本，和发出去的请求体是同一份 */
export function signRequest(data: unknown): Promise<TypedResponse<any>> {
  return requestJson(`https://u.y.qq.com/cgi-bin/musics.fcg?sign=${zzcSign(JSON.stringify(data))}`, {
    headers: { 'User-Agent': 'QQMusic 14090508(android 12)' },
    json: data,
  });
}

// ---------------------------------------------------------------- 歌曲

const FILE_SIZES: [string, Quality][] = [
  ['size_128mp3', '128k'],
  ['size_320mp3', '320k'],
  ['size_flac', 'flac'],
  ['size_hires', 'flac24bit'],
];

/**
 * 按 file 里各音质的文件大小列出音质，从低到高。大小为 0 表示没有这个音质。
 * looseFirst：lx 的搜索和歌曲信息接口判断 128k 用的是 `!= 0`（其余都是 `!== 0`），字符串 "0" 也算没有
 */
function qualities(file: any, looseFirst: boolean): Pick<RawSong, 'types' | '_types'> {
  const types: RawSong['types'] = [];
  const _types: RawSong['_types'] = {};
  for (const [key, type] of FILE_SIZES) {
    const value = file[key];
    const has = looseFirst && key === 'size_128mp3' ? !isZero(value) : value !== 0;
    if (!has) continue;
    const size = sizeFormate(value);
    types.push({ type, size });
    _types[type] = { size };
  }
  return { types, _types };
}

/** 没有专辑时用第一个歌手的头像 */
function coverUrl(noAlbum: boolean, albumMid: unknown, singers: any[] | undefined): string {
  if (!noAlbum) return `https://y.gtimg.cn/music/photo_new/T002R500x500M000${albumMid}.jpg`;
  return singers?.length ? `https://y.gtimg.cn/music/photo_new/T001R500x500M000${singers[0].mid}.jpg` : '';
}

/** 搜索结果里的歌曲。没有 media_mid 的（无法播放）返回 null */
export function parseSearchSong(item: any): RawSong | null {
  if (!item.file?.media_mid) return null;
  const albumName: string = item.album ? item.album.name : '';
  const albumId: string = item.album ? item.album.mid : '';
  return {
    singer: formatSingerName(item.singer, 'name'),
    name: item.title,
    albumName,
    albumId,
    source: 'tx',
    interval: item.interval ? formatPlayTime(item.interval) : null,
    songId: item.id,
    albumMid: item.album?.mid ?? '',
    strMediaMid: item.file.media_mid,
    songmid: item.mid,
    // 搜索接口看专辑 mid 判断有没有专辑
    img: coverUrl(albumId === '' || albumId === '空', albumId, item.singer),
    ...qualities(item.file, true),
  };
}

/** 榜单、歌单里的歌曲（字段和搜索结果一样，但判断规则略有不同，见 lx 的 filterData） */
export function parseListSong(item: any): RawSong {
  return {
    singer: formatSingerName(item.singer, 'name'),
    name: item.title,
    albumName: item.album.name,
    albumId: item.album.mid,
    source: 'tx',
    interval: formatPlayTime(item.interval),
    songId: item.id,
    albumMid: item.album.mid,
    strMediaMid: item.file.media_mid,
    songmid: item.mid,
    // 这里看的是专辑名
    img: coverUrl(item.album.name === '' || item.album.name === '空', item.album.mid, item.singer),
    ...qualities(item.file, false),
  };
}
