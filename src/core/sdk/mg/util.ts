/**
 * 咪咕的公共工具：搜索签名、带重试的接口请求、几种歌曲格式的解析。
 * 行为参考 lx mg/musicSearch.js、mg/utils/index.js、mg/musicInfo.js，由 tests/sdk/replay.test.ts 差分。
 */
import { getPlatform } from '../../platform';
import type { MusicInfoOnline, Quality } from '../../types/music';
import { BadResponseError, requestText, retry, type RequestOptions } from '../http';
import { formatPlayTime, formatSingerName, sizeFormate, toMusicInfo, type RawSong } from '../util';

export const SUCCESS = '000000';

// ---------------------------------------------------------------- 签名

const DEVICE_ID = '963B7AA0D21511ED807EE5846EC87D20';
const SIGNATURE_MD5 = '6cdc72a439cef99a3418d2a78aa28c73';

/** 搜索接口的签名头：md5(关键词 + 固定串 + 设备 id + 时间戳) */
export function searchHeaders(keyword: string): Record<string, string> {
  const time = String(Date.now());
  const sign = getPlatform().crypto.md5(`${keyword}${SIGNATURE_MD5}yyapp2d16148780a1dcc7408e06336b98cfd50${DEVICE_ID}${time}`);
  return {
    uiVersion: 'A_music_3.6.1',
    deviceId: DEVICE_ID,
    timestamp: time,
    sign,
    channel: '0146921',
    'User-Agent': 'Mozilla/5.0 (Linux; U; Android 11.0.0; zh-cn; MI 11 Build/OPR1.170623.032) AppleWebKit/534.30 (KHTML, like Gecko) Version/4.0 Mobile Safari/534.30',
  };
}

// ---------------------------------------------------------------- 请求

/** lx 的 fetchData：响应能解析成 JSON 就给对象，否则给原文 */
function parseBody(text: string): any {
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
}

/** 咪咕用 code（个别接口是 returnCode）等于 '000000' 表示成功 */
const isSuccess = (body: any): boolean => (body?.code !== undefined ? body.code : body?.returnCode) === SUCCESS;

/**
 * 咪咕接口的通用请求（lx 的 createHttpFetch）：网络错误、非 200、错误码都重试，共 3 次。
 * 成功时返回 data，没有 data 时返回整个响应体。
 */
export function mgFetch(url: string, opts: RequestOptions = {}): Promise<any> {
  return retry(
    async () => {
      const resp = await requestText(url, opts);
      const body = parseBody(resp.body);
      if (resp.statusCode !== 200 || !isSuccess(body)) throw new BadResponseError(`咪咕接口返回错误：${url}`);
      return body.data || body;
    },
    { network: true },
  );
}

// ---------------------------------------------------------------- 音质

type Formats = Pick<RawSong, 'types' | '_types'>;

/** 平台的 formatType → 音质。搜索接口的无损 24 位叫 ZQ24，其余接口叫 ZQ */
const FORMATS: Record<string, Quality> = { PQ: '128k', HQ: '320k', SQ: 'flac', ZQ: 'flac24bit' };
const SEARCH_FORMATS: Record<string, Quality> = { PQ: '128k', HQ: '320k', SQ: 'flac', ZQ24: 'flac24bit' };

function toQualities(formats: any[] | undefined, map: Record<string, Quality>, sizeOf: (f: any) => number): Formats {
  const types: RawSong['types'] = [];
  const _types: RawSong['_types'] = {};
  for (const f of formats ?? []) {
    const type = map[f.formatType];
    if (!type) continue;
    const size = sizeFormate(sizeOf(f));
    types.push({ type, size });
    _types[type] = { size };
  }
  return { types, _types };
}

/** 同一首歌只留第一次出现的 */
function unique<T>(list: T[], key: (item: T) => unknown): T[] {
  const seen = new Set<unknown>();
  return list.filter((item) => {
    const k = key(item);
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
}

// ---------------------------------------------------------------- 歌曲

/** 搜索接口的歌曲。图片是相对路径时补上域名（lx 只看 img3 是不是完整地址，保持一致） */
export function parseSearchSongs(groups: any[][]): MusicInfoOnline[] {
  const items = unique(
    groups.flat().filter((d) => d.songId && d.copyrightId),
    (d) => d.copyrightId,
  );
  return items.map((d) => {
    let img = d.img3 || d.img2 || d.img1 || null;
    if (img && !/https?:/.test(String(d.img3))) img = `http://d.musicapp.migu.cn${img}`;
    return toMusicInfo({
      singer: formatSingerName(d.singerList),
      name: d.name,
      albumName: d.album,
      albumId: d.albumId,
      songmid: d.songId,
      copyrightId: d.copyrightId,
      source: 'mg',
      interval: formatPlayTime(d.duration),
      img,
      lrcUrl: d.lrcUrl,
      mrcUrl: d.mrcurl,
      trcUrl: d.trcUrl,
      ...toQualities(d.audioFormats, SEARCH_FORMATS, (f) => f.asize ?? f.isize),
    });
  });
}

/** 歌曲信息接口（resourceinfo.do）和榜单的歌曲，lx 的 filterMusicInfoList */
export function parseResourceSongs(list: any[]): RawSong[] {
  return unique(
    list.filter((item) => item.songId),
    (item) => item.songId,
  ).map((item) => ({
    singer: formatSingerName(item.artists, 'name'),
    name: item.songName,
    albumName: item.album,
    albumId: item.albumId,
    songmid: item.songId,
    copyrightId: item.copyrightId,
    source: 'mg',
    // length 形如 00:03:25，取最后的 mm:ss
    interval: /(\d\d:\d\d)$/.exec(String(item.length))?.[1] ?? null,
    img: item.albumImgs?.length ? item.albumImgs[0].img : null,
    lrcUrl: item.lrcUrl,
    mrcUrl: item.mrcUrl,
    trcUrl: item.trcUrl,
    ...toQualities(item.newRateFormats, FORMATS, (f) => f.size ?? f.androidSize),
  }));
}

/**
 * 歌单详情的歌曲，lx 的 filterMusicInfoListV5。
 * 这个接口的音质大小在 asize/isize 里，lx 读的是 size/androidSize，所以大小总是 0 B；图片是相对路径也没补域名。保持一致。
 */
export function parseV5Songs(list: any[]): MusicInfoOnline[] {
  return unique(
    list.filter((item) => item.songId),
    (item) => item.songId,
  ).map((item) =>
    toMusicInfo({
      singer: formatSingerName(item.singerList, 'name'),
      name: item.songName,
      albumName: item.album,
      albumId: item.albumId,
      songmid: item.songId,
      copyrightId: item.copyrightId,
      source: 'mg',
      interval: formatPlayTime(item.duration),
      img: item.img3 || item.img2 || item.img1 || null,
      lrcUrl: item.lrcUrl,
      mrcUrl: item.mrcUrl,
      trcUrl: item.trcUrl,
      ...toQualities(item.audioFormats, FORMATS, (f) => f.size ?? f.androidSize),
    }),
  );
}

const RESOURCE_INFO = 'https://c.musicapp.migu.cn/MIGUM2.0/v1.0/content/resourceinfo.do?resourceType=2';
const BATCH = 100;

/**
 * 按 songId 批量查歌曲信息。
 * lx 这里有 bug（对 Promise 又套了一层 Promise.all，必定失败），这里按它的本意实现：分批并行请求再合并。
 */
export async function getMusicInfos(ids: (string | number)[]): Promise<RawSong[]> {
  const batches: (string | number)[][] = [];
  for (let i = 0; i < ids.length; i += BATCH) batches.push(ids.slice(i, i + BATCH));
  const groups = await Promise.all(batches.map((batch) => mgFetch(RESOURCE_INFO, { method: 'post', form: { resourceId: batch.join('|') } }).then((data) => data.resource as any[])));
  return parseResourceSongs(groups.flat());
}
