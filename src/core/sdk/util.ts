/**
 * 曲库 SDK 的公共工具。行为对齐 lx 的 src/utils/common.ts、index.ts，
 * 由 tests/sdk/util.test.ts 对照 lx 算出的 golden fixture。
 */
import { toNewMusicInfo } from '../music/convert';
import type { MusicInfoOnline, OnlineSource, QualityItem } from '../types/music';

// ---------------------------------------------------------------- HTML 实体

/** HTML 数字实体里 0x80–0x9F 按 Windows-1252 解释（HTML 规范，he 也这样） */
const CP1252 = '€\u0081‚ƒ„…†‡ˆ‰Š‹Œ\u008dŽ\u008f\u0090‘’“”•–—˜™š›œ\u009džŸ';

const LATIN1 =
  'nbsp iexcl cent pound curren yen brvbar sect uml copy ordf laquo not shy reg macr deg plusmn sup2 sup3 acute micro para middot cedil sup1 ordm raquo frac14 frac12 frac34 iquest ' +
  'Agrave Aacute Acirc Atilde Auml Aring AElig Ccedil Egrave Eacute Ecirc Euml Igrave Iacute Icirc Iuml ETH Ntilde Ograve Oacute Ocirc Otilde Ouml times Oslash Ugrave Uacute Ucirc Uuml Yacute THORN szlig ' +
  'agrave aacute acirc atilde auml aring aelig ccedil egrave eacute ecirc euml igrave iacute icirc iuml eth ntilde ograve oacute ocirc otilde ouml divide oslash ugrave uacute ucirc uuml yacute thorn yuml';

const NAMED: Record<string, string> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  hellip: '…',
  mdash: '—',
  ndash: '–',
  lsquo: '‘',
  rsquo: '’',
  ldquo: '“',
  rdquo: '”',
  bull: '•',
  trade: '™',
  euro: '€',
  OElig: 'Œ',
  oelig: 'œ',
  Scaron: 'Š',
  scaron: 'š',
  Yuml: 'Ÿ',
  ensp: ' ',
  emsp: ' ',
  thinsp: ' ',
  zwnj: '‌',
  zwj: '‍',
};
LATIN1.split(' ').forEach((name, i) => {
  NAMED[name] = String.fromCharCode(0xa0 + i);
});

function decodeCodePoint(code: number): string {
  if (code >= 0x80 && code <= 0x9f) return CP1252[code - 0x80] as string;
  if (code === 0 || code > 0x10ffff || (code >= 0xd800 && code <= 0xdfff)) return '�';
  return String.fromCodePoint(code);
}

/**
 * 解 HTML 实体，用途和 lx 的 decodeName（he.decode）相同。
 * 只认带分号的实体（"R&B"、"AT&T" 不受影响）；不认识的命名实体原样保留。
 */
export function decodeName(str: string | null | undefined): string {
  if (!str) return '';
  return str.replace(/&(?:#(\d+)|#[xX]([\da-fA-F]+)|([a-zA-Z][a-zA-Z0-9]*));/g, (all, dec, hex, name) => {
    if (dec) return decodeCodePoint(parseInt(dec, 10));
    if (hex) return decodeCodePoint(parseInt(hex, 16));
    return NAMED[name] ?? all;
  });
}

// ---------------------------------------------------------------- 格式化

const pad2 = (n: number): string => (n < 10 ? `0${n}` : String(n));

/** 秒 → mm:ss。0 秒返回 --/--（和 lx 一致） */
export function formatPlayTime(seconds: number): string {
  const m = Math.trunc(seconds / 60);
  const s = Math.trunc(seconds % 60);
  return m === 0 && s === 0 ? '--/--' : `${pad2(m)}:${pad2(s)}`;
}

/** 字节 → 3.20 MiB 这种写法。lx 显示的音质大小就是这样 */
export function sizeFormate(size: number): string {
  if (!size) return '0 B';
  const units = ['B', 'KiB', 'MiB', 'GiB', 'TiB'];
  const n = Math.floor(Math.log(size) / Math.log(1024));
  return `${(size / Math.pow(1024, n)).toFixed(2)} ${units[n]}`;
}

export function formatPlayCount(num: number): string {
  if (num > 100000000) return `${Math.trunc(num / 10000000) / 10}亿`;
  if (num > 10000) return `${Math.trunc(num / 1000) / 10}万`;
  return String(num);
}

/** 平台返回的播放量可能是数字、字符串或没有 */
export function playCountText(value: unknown): string | undefined {
  if (value == null) return undefined;
  const n = Number(value);
  return Number.isNaN(n) ? String(value) : formatPlayCount(n);
}

/** format 里的 Y M D h m s 各替换一次。无法解析时返回空字符串（时区用设备本地时区，和 lx 一致） */
export function dateFormat(input: number | string | Date | null | undefined, format = 'Y-M-D h:m:s'): string {
  if (!input) return '';
  let date: Date;
  if (typeof input === 'string') {
    date = new Date(input.includes('T') ? input : (input.split('.')[0] as string).replace(/-/g, '/'));
  } else if (typeof input === 'number') {
    date = new Date(input);
  } else {
    date = input;
  }
  return format
    .replace('Y', String(date.getFullYear()))
    .replace('M', pad2(date.getMonth() + 1))
    .replace('D', pad2(date.getDate()))
    .replace('h', pad2(date.getHours()))
    .replace('m', pad2(date.getMinutes()))
    .replace('s', pad2(date.getSeconds()));
}

/** 歌手数组 → 'a、b'。入参不是数组时当字符串处理 */
export function formatSingerName(singers: unknown, nameKey = 'name', join = '、'): string {
  if (Array.isArray(singers)) {
    const names = singers.map((s) => (s as Record<string, unknown>)[nameKey]).filter(Boolean);
    return decodeName(names.join(join));
  }
  return decodeName(String(singers ?? ''));
}

// ---------------------------------------------------------------- 歌曲

/**
 * 各平台解析出来的中间格式，就是 lx 的旧格式。
 * 先拼成这样再走 toNewMusicInfo，id 规则和 meta 字段就自动和 lx 一致。
 */
export type RawSong = {
  name: string;
  singer: string;
  source: OnlineSource;
  songmid: string | number;
  interval: string | null;
  albumName: string;
  albumId?: string | number;
  img?: string | null;
  types: (QualityItem & { hash?: string })[];
  _types: Record<string, { size: string | null; hash?: string }>;
  hash?: string;
  strMediaMid?: string;
  albumMid?: string;
  songId?: number;
  copyrightId?: string;
  lrcUrl?: string;
  mrcUrl?: string;
  trcUrl?: string;
};

export const toMusicInfo = (raw: RawSong): MusicInfoOnline => toNewMusicInfo(raw) as MusicInfoOnline;

/** 收窄到某个平台的歌曲；传错平台说明调用方有 bug，直接抛错 */
export function expectSource<S extends OnlineSource>(music: MusicInfoOnline, source: S): Extract<MusicInfoOnline, { source: S }> {
  if (music.source !== source) throw new Error(`歌曲来自 ${music.source}，不能交给 ${source} 处理`);
  return music as Extract<MusicInfoOnline, { source: S }>;
}
