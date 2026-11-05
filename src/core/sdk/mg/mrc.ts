/**
 * 咪咕逐字歌词（mrc）。文件是十六进制密文：每 16 位是一个 64 位整数，
 * 用 64 位版的 XXTEA 解密后按 UTF-16LE 还原成文本。
 * 行为参考 lx mg/utils/mrc.js、mg/lyric.js 的 mrcTools.parseLyric。
 *
 * 解密照 lx 的写法用有符号 64 位整数（BigInt.asIntN）和算术右移，
 * 这和标准 XXTEA（无符号、逻辑右移）不同，但平台的密文就是这样生成的。
 */

const DELTA = 2654435769n;
const KEY = [27303562373562475n, 18014862372307051n, 22799692160172081n, 34058940340699235n];
/** 太短的内容不是密文，原样返回（和 lx 一致） */
const MIN_LENGTH = 32;

const i64 = (x: bigint): bigint => BigInt.asIntN(64, x);

function mx(sum: bigint, y: bigint, z: bigint, p: bigint, e: bigint): bigint {
  const key = KEY[Number((p & 3n) ^ e)] as bigint;
  return i64((((z >> 5n) ^ (y << 2n)) + ((y >> 3n) ^ (z << 4n))) ^ ((sum ^ y) + (key ^ z)));
}

function teaDecrypt(v: bigint[]): void {
  const n = v.length;
  let y = v[0] as bigint;
  let sum = i64(BigInt(6 + Math.floor(52 / n)) * DELTA);
  while (sum !== 0n) {
    const e = (sum >> 2n) & 3n;
    for (let p = n - 1; p > 0; p--) {
      const z = v[p - 1] as bigint;
      y = v[p] = i64((v[p] as bigint) - mx(sum, y, z, BigInt(p), e));
    }
    const z = v[n - 1] as bigint;
    y = v[0] = i64((v[0] as bigint) - mx(sum, y, z, 0n, e));
    sum = i64(sum - DELTA);
  }
}

export function decryptMrc(hex: string): string {
  if (hex.length < MIN_LENGTH) return hex;
  const v: bigint[] = [];
  for (let i = 0; i + 16 <= hex.length; i += 16) v.push(i64(BigInt(`0x${hex.substring(i, i + 16)}`)));
  teaDecrypt(v);
  // 每个整数按小端序是 8 个字节，也就是 4 个 UTF-16 码元
  let out = '';
  for (let x of v) {
    for (let k = 0; k < 4; k++) {
      out += String.fromCharCode(Number(x & 0xffffn));
      x >>= 16n;
    }
  }
  return out;
}

// ---------------------------------------------------------------- mrc → lxlyric

/** mrc 的行：[开始毫秒,时长]字(开始毫秒,时长)字(开始毫秒,时长)…，字的时间是绝对时间，写在字后面 */
const LINE_TIME = /^\s*\[(\d+),\d+\]/;
const WORD_TIME = /\(\d+,\d+\)/;
const WORD_TIME_ALL = /(\(\d+,\d+\))/g;

const pad = (n: number, len: number): string => String(n).padStart(len, '0');

function formatTime(ms: number): string {
  const seconds = ms / 1000;
  return `${pad(Math.trunc(seconds / 60), 2)}:${pad(Math.trunc(seconds % 60), 2)}.${pad(ms % 1000, 3)}`;
}

export function parseMrc(text: string): { lyric: string; lxlyric: string } {
  const lrc: string[] = [];
  const lx: string[] = [];
  for (const line of text.replace(/\r/g, '').split('\n')) {
    if (line.length < 6) continue;
    const m = LINE_TIME.exec(line);
    if (!m) continue;
    const start = parseInt(m[1] as string, 10);
    const time = formatTime(start);
    const words = line.replace(LINE_TIME, '');
    lrc.push(`[${time}]${words.replace(WORD_TIME_ALL, '')}`);

    const times = words.match(WORD_TIME_ALL);
    if (!times) continue;
    // 第 i 个时间属于它前面的第 i 段文字；时间改成相对行首
    const texts = words.split(WORD_TIME);
    const out = times.map((t, i) => {
      const [, wordStart, duration] = /\((\d+),(\d+)\)/.exec(t) as RegExpExecArray;
      return `<${Math.trunc(parseInt(wordStart as string, 10) - start)},${duration}>${texts[i]}`;
    });
    lx.push(`[${time}]${out.join('')}`);
  }
  return { lyric: lrc.join('\n'), lxlyric: lx.join('\n') };
}
