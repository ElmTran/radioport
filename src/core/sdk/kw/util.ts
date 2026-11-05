/**
 * 酷我的公共工具：歌手格式、单引号 JSON、音质解析、榜单接口的加密。
 * 行为参考 lx kw/util.js，由 tests/sdk/replay.test.ts 差分。
 */
import { AesMode, getPlatform } from '../../platform';
import { bytesToBase64, utf8 } from '../../util/bytes';
import type { Quality } from '../../types/music';
import type { RawSong } from '../util';

export const formatSinger = (raw: string): string => raw.replace(/&/g, '、');

/** 酷我部分接口返回单引号的"JSON" */
export function parseQuotedJson(text: string): any {
  return JSON.parse(text.replace(/('(?=(,\s*')))|('(?=:))|((?<=([:,]\s*))')|((?<={)')|('(?=}))/g, '"'));
}

const M_INFO = /level:(\w+),bitrate:(\d+),format:(\w+),size:([\w.]+)/;
const BITRATE: Record<string, Quality> = { '4000': 'flac24bit', '2000': 'flac', '320': '320k', '128': '128k' };

type Qualities = Pick<RawSong, 'types' | '_types'>;

/**
 * 解析 N_MINFO：`level:ff,bitrate:2000,format:flac,size:26.62Mb;...`。
 * 平台按音质从高到低给，反转成从低到高。_types 的大小转大写，types 保留原样（和 lx 一致）。
 */
export function parseMinfo(minfo: string): Qualities {
  const types: Qualities['types'] = [];
  const _types: Qualities['_types'] = {};
  for (const part of minfo.split(';')) {
    const m = M_INFO.exec(part);
    const type = m && BITRATE[m[2] as string];
    if (!m || !type) continue;
    const size = m[4] as string;
    types.push({ type, size });
    _types[type] = { size: size.toUpperCase() };
  }
  types.reverse();
  return { types, _types };
}

const RANK: Record<string, number> = { '128k': 1, '320k': 2, flac: 3, flac24bit: 4 };

/** 榜单接口的 n_minfo：同一音质只取第一条，大小都转大写，按音质从低到高排 */
export function parseBoardMinfo(minfo: string): Qualities {
  const types: Qualities['types'] = [];
  const _types: Qualities['_types'] = {};
  for (const part of minfo.split(';')) {
    const m = M_INFO.exec(part);
    const type = m && BITRATE[m[2] as string];
    if (!m || !type || _types[type]) continue;
    const size = (m[4] as string).toUpperCase();
    types.push({ type, size });
    _types[type] = { size };
  }
  types.sort((a, b) => (RANK[a.type] as number) - (RANK[b.type] as number));
  return { types, _types };
}

// ---------------------------------------------------------------- wbd 接口的加解密

const WBD_KEY = 'cFcnPcf6Kb85RC1y3V6M5A==';
const WBD_APP_ID = 'y67sprxhhpws';

export function wbdBuildParam(data: unknown): string {
  const { crypto } = getPlatform();
  const encrypted = crypto.aesEncrypt(bytesToBase64(utf8.encode(JSON.stringify(data))), WBD_KEY, '', AesMode.ECB);
  const time = Date.now();
  const sign = crypto.md5(`${WBD_APP_ID}${encrypted}${time}`).toUpperCase();
  return `data=${encodeURIComponent(encrypted)}&time=${time}&appId=${WBD_APP_ID}&sign=${sign}`;
}

export function wbdDecode(body: string): any {
  return JSON.parse(getPlatform().crypto.aesDecrypt(decodeURIComponent(body), WBD_KEY, '', AesMode.ECB));
}
