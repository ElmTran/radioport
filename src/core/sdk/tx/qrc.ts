/**
 * QQ 音乐 QRC 歌词解密：hex → 3DES（ECB、无填充）→ zlib inflate → UTF-8。
 *
 * 这不是标准 DES，没法交给平台的加密模块：
 * - S 盒有两个值和标准不同（S2[23] = 15、S4[53] = 10，标准是 14、1）；
 * - 取位按"32 位小端字里的大端位序"来数（见 bitnum），输出的字节顺序也跟着换。
 * 行为参考 lx tx/qrcDecode.js（由原 C++ 插件逐行移植），scenarios/tx.mjs 用 lx 的实现加密造数据来差分。
 */
import { getPlatform } from '../../platform';
import { hexToBytes, utf8 } from '../../util/bytes';

// prettier-ignore
const SBOX: readonly (readonly number[])[] = [
  [14, 4, 13, 1, 2, 15, 11, 8, 3, 10, 6, 12, 5, 9, 0, 7, 0, 15, 7, 4, 14, 2, 13, 1, 10, 6, 12, 11, 9, 5, 3, 8, 4, 1, 14, 8, 13, 6, 2, 11, 15, 12, 9, 7, 3, 10, 5, 0, 15, 12, 8, 2, 4, 9, 1, 7, 5, 11, 3, 14, 10, 0, 6, 13],
  [15, 1, 8, 14, 6, 11, 3, 4, 9, 7, 2, 13, 12, 0, 5, 10, 3, 13, 4, 7, 15, 2, 8, 15, 12, 0, 1, 10, 6, 9, 11, 5, 0, 14, 7, 11, 10, 4, 13, 1, 5, 8, 12, 6, 9, 3, 2, 15, 13, 8, 10, 1, 3, 15, 4, 2, 11, 6, 7, 12, 0, 5, 14, 9],
  [10, 0, 9, 14, 6, 3, 15, 5, 1, 13, 12, 7, 11, 4, 2, 8, 13, 7, 0, 9, 3, 4, 6, 10, 2, 8, 5, 14, 12, 11, 15, 1, 13, 6, 4, 9, 8, 15, 3, 0, 11, 1, 2, 12, 5, 10, 14, 7, 1, 10, 13, 0, 6, 9, 8, 7, 4, 15, 14, 3, 11, 5, 2, 12],
  [7, 13, 14, 3, 0, 6, 9, 10, 1, 2, 8, 5, 11, 12, 4, 15, 13, 8, 11, 5, 6, 15, 0, 3, 4, 7, 2, 12, 1, 10, 14, 9, 10, 6, 9, 0, 12, 11, 7, 13, 15, 1, 3, 14, 5, 2, 8, 4, 3, 15, 0, 6, 10, 10, 13, 8, 9, 4, 5, 11, 12, 7, 2, 14],
  [2, 12, 4, 1, 7, 10, 11, 6, 8, 5, 3, 15, 13, 0, 14, 9, 14, 11, 2, 12, 4, 7, 13, 1, 5, 0, 15, 10, 3, 9, 8, 6, 4, 2, 1, 11, 10, 13, 7, 8, 15, 9, 12, 5, 6, 3, 0, 14, 11, 8, 12, 7, 1, 14, 2, 13, 6, 15, 0, 9, 10, 4, 5, 3],
  [12, 1, 10, 15, 9, 2, 6, 8, 0, 13, 3, 4, 14, 7, 5, 11, 10, 15, 4, 2, 7, 12, 9, 5, 6, 1, 13, 14, 0, 11, 3, 8, 9, 14, 15, 5, 2, 8, 12, 3, 7, 0, 4, 10, 1, 13, 11, 6, 4, 3, 2, 12, 9, 5, 15, 10, 11, 14, 1, 7, 6, 0, 8, 13],
  [4, 11, 2, 14, 15, 0, 8, 13, 3, 12, 9, 7, 5, 10, 6, 1, 13, 0, 11, 7, 4, 9, 1, 10, 14, 3, 5, 12, 2, 15, 8, 6, 1, 4, 11, 13, 12, 3, 7, 14, 10, 15, 6, 8, 0, 5, 9, 2, 6, 11, 13, 8, 1, 4, 10, 7, 9, 5, 0, 15, 14, 2, 3, 12],
  [13, 2, 8, 4, 6, 15, 11, 1, 10, 9, 3, 14, 5, 0, 12, 7, 1, 15, 13, 8, 10, 3, 7, 4, 12, 5, 6, 11, 0, 14, 9, 2, 7, 11, 4, 1, 9, 12, 14, 2, 0, 6, 10, 13, 15, 3, 5, 8, 2, 1, 14, 7, 4, 10, 8, 13, 15, 12, 9, 0, 3, 5, 6, 11],
];

/** 初始置换：结果从最高位起依次取输入的这些位 */
// prettier-ignore
const IP_LEFT = [57, 49, 41, 33, 25, 17, 9, 1, 59, 51, 43, 35, 27, 19, 11, 3, 61, 53, 45, 37, 29, 21, 13, 5, 63, 55, 47, 39, 31, 23, 15, 7];
// prettier-ignore
const IP_RIGHT = [56, 48, 40, 32, 24, 16, 8, 0, 58, 50, 42, 34, 26, 18, 10, 2, 60, 52, 44, 36, 28, 20, 12, 4, 62, 54, 46, 38, 30, 22, 14, 6];
/** 轮函数最后的 P 置换：结果的第 i 位（从最高位数）取 S 盒输出的第 P[i] 位 */
// prettier-ignore
const P = [15, 6, 19, 20, 28, 11, 27, 16, 0, 14, 22, 25, 4, 17, 30, 9, 1, 7, 23, 13, 31, 26, 2, 8, 18, 12, 29, 5, 21, 10, 3, 24];
const KEY_SHIFT = [1, 1, 2, 2, 2, 2, 2, 2, 1, 2, 2, 2, 2, 2, 2, 1];
// prettier-ignore
const KEY_PERM_C = [56, 48, 40, 32, 24, 16, 8, 0, 57, 49, 41, 33, 25, 17, 9, 1, 58, 50, 42, 34, 26, 18, 10, 2, 59, 51, 43, 35];
// prettier-ignore
const KEY_PERM_D = [62, 54, 46, 38, 30, 22, 14, 6, 61, 53, 45, 37, 29, 21, 13, 5, 60, 52, 44, 36, 28, 20, 12, 4, 27, 19, 11, 3];
// prettier-ignore
const KEY_COMPRESSION = [13, 16, 10, 23, 0, 4, 2, 27, 14, 5, 20, 9, 22, 18, 11, 3, 25, 7, 15, 6, 26, 19, 12, 1, 40, 51, 30, 36, 46, 54, 29, 39, 50, 44, 32, 47, 43, 48, 38, 55, 33, 52, 45, 41, 49, 35, 28, 31];

// 位运算一律当无符号 32 位处理（>>> 0），和原 C++ 的 uint32_t 溢出行为一致

/** 取字节数组的第 b 位放到第 c 位。字节数组按 32 位小端字分组，组内从高位往低位数 */
const bitnum = (a: Uint8Array, b: number, c: number): number => ((((a[((b / 32) | 0) * 4 + 3 - (((b % 32) / 8) | 0)] as number) >>> (7 - (b % 8))) & 1) << c) >>> 0;
/** 取 a 从最高位数的第 b 位，放到第 c 位（从最低位数） */
const bitnumIntr = (a: number, b: number, c: number): number => (((a >>> (31 - b)) & 1) << c) >>> 0;
/** 取 a 从最高位数的第 b 位，放到从最高位数的第 c 位 */
const bitnumIntl = (a: number, b: number, c: number): number => ((((a << b) >>> 0) & 0x80000000) >>> 0) >>> c;
/** 6 位输入换成 S 盒的下标：表是按"首尾两位选行"排好的一维数组 */
const sboxIndex = (a: number): number => (a & 32) | ((a & 31) >>> 1) | ((a & 1) << 4);

function initialPermutation(input: Uint8Array): [number, number] {
  let left = 0;
  let right = 0;
  for (let i = 0; i < 32; i++) {
    left |= bitnum(input, IP_LEFT[i] as number, 31 - i);
    right |= bitnum(input, IP_RIGHT[i] as number, 31 - i);
  }
  return [left >>> 0, right >>> 0];
}

/** 逆置换。输出的第 i 个字节由两半各自的第 (i+4)%8、+8、+16、+24 位交错组成 */
function inversePermutation(left: number, right: number, out: Uint8Array): void {
  for (let i = 0; i < 8; i++) {
    const b = (i + 4) % 8;
    let byte = 0;
    for (let k = 0; k < 4; k++) {
      byte |= bitnumIntr(right, b + 8 * k, 7 - 2 * k) | bitnumIntr(left, b + 8 * k, 6 - 2 * k);
    }
    out[i] = byte & 0xff;
  }
}

/** 轮函数：32 位扩展成 48 位，和子密钥异或，过 S 盒，再做 P 置换 */
function feistel(state: number, key: Uint8Array): number {
  const t1 =
    (bitnumIntl(state, 31, 0) |
      ((state & 0xf0000000) >>> 1) |
      bitnumIntl(state, 4, 5) |
      bitnumIntl(state, 3, 6) |
      ((state & 0x0f000000) >>> 3) |
      bitnumIntl(state, 8, 11) |
      bitnumIntl(state, 7, 12) |
      ((state & 0x00f00000) >>> 5) |
      bitnumIntl(state, 12, 17) |
      bitnumIntl(state, 11, 18) |
      ((state & 0x000f0000) >>> 7) |
      bitnumIntl(state, 16, 23)) >>>
    0;
  const t2 =
    (bitnumIntl(state, 15, 0) |
      ((state & 0x0000f000) << 15) |
      bitnumIntl(state, 20, 5) |
      bitnumIntl(state, 19, 6) |
      ((state & 0x00000f00) << 13) |
      bitnumIntl(state, 24, 11) |
      bitnumIntl(state, 23, 12) |
      ((state & 0x000000f0) << 11) |
      bitnumIntl(state, 28, 17) |
      bitnumIntl(state, 27, 18) |
      ((state & 0x0000000f) << 9) |
      bitnumIntl(state, 0, 23)) >>>
    0;

  // 两个 32 位数各取高 24 位，拼成 48 位，和子密钥异或
  const x = new Uint8Array([t1 >>> 24, t1 >>> 16, t1 >>> 8, t2 >>> 24, t2 >>> 16, t2 >>> 8]);
  for (let i = 0; i < 6; i++) x[i] = (x[i] as number) ^ (key[i] as number);

  // 48 位切成 8 段 6 位，各过一个 S 盒，得到 8 个 4 位数
  let s = 0;
  for (let k = 0; k < 8; k++) {
    const bit = 6 * k;
    const byte = bit >> 3;
    const word = ((x[byte] as number) << 8) | (x[byte + 1] ?? 0);
    const six = (word >> (10 - (bit & 7))) & 0x3f;
    s |= ((SBOX[k] as number[])[sboxIndex(six)] as number) << (28 - 4 * k);
  }
  s >>>= 0;

  let out = 0;
  for (let i = 0; i < 32; i++) out |= bitnumIntl(s, P[i] as number, i);
  return out >>> 0;
}

type Schedule = Uint8Array[];

function desBlock(input: Uint8Array, schedule: Schedule, output: Uint8Array): void {
  let [left, right] = initialPermutation(input);
  for (let i = 0; i < 15; i++) {
    const prev = right;
    right = (feistel(right, schedule[i] as Uint8Array) ^ left) >>> 0;
    left = prev;
  }
  left = (feistel(right, schedule[15] as Uint8Array) ^ left) >>> 0;
  inversePermutation(left, right, output);
}

/** 16 轮子密钥，每个 6 字节。解密时倒序排放 */
function keySchedule(key: Uint8Array, decrypt: boolean): Schedule {
  const schedule = Array.from({ length: 16 }, () => new Uint8Array(6));
  let c = 0;
  let d = 0;
  for (let i = 0; i < 28; i++) {
    c = (c | bitnum(key, KEY_PERM_C[i] as number, 31 - i)) >>> 0;
    d = (d | bitnum(key, KEY_PERM_D[i] as number, 31 - i)) >>> 0;
  }
  for (let i = 0; i < 16; i++) {
    const shift = KEY_SHIFT[i] as number;
    c = ((((c << shift) >>> 0) | (c >>> (28 - shift))) & 0xfffffff0) >>> 0;
    d = ((((d << shift) >>> 0) | (d >>> (28 - shift))) & 0xfffffff0) >>> 0;
    const sub = schedule[decrypt ? 15 - i : i] as Uint8Array;
    for (let j = 0; j < 48; j++) {
      // 前 24 位从 C 里取，后 24 位从 D 里取（D 的下标表整体偏了 27）
      const bit = j < 24 ? bitnumIntr(c, KEY_COMPRESSION[j] as number, 7 - (j % 8)) : bitnumIntr(d, (KEY_COMPRESSION[j] as number) - 27, 7 - (j % 8));
      sub[j >> 3] = (sub[j >> 3] as number) | bit;
    }
  }
  return schedule;
}

/** 固定密钥 `!@#)(*$%123ZXC!@!@#)(NHL` */
const QRC_KEY = utf8.encode('!@#)(*$%123ZXC!@!@#)(NHL');

let decryptSchedules: Schedule[] | null = null;

/** 3DES（EDE）解密方向的三组子密钥：K3 解、K2 加、K1 解 */
function getDecryptSchedules(): Schedule[] {
  decryptSchedules ??= [keySchedule(QRC_KEY.subarray(16, 24), true), keySchedule(QRC_KEY.subarray(8, 16), false), keySchedule(QRC_KEY.subarray(0, 8), true)];
  return decryptSchedules;
}

function tripleDesDecryptBlock(block: Uint8Array, schedules: Schedule[]): void {
  const a = new Uint8Array(8);
  const b = new Uint8Array(8);
  desBlock(block, schedules[0] as Schedule, a);
  desBlock(a, schedules[1] as Schedule, b);
  desBlock(b, schedules[2] as Schedule, block);
}

/** 按 Node 的 Buffer.from(hex, 'hex') 的规则取开头合法的部分（lx 就是这样解析的） */
const HEX_PREFIX = /^(?:[\da-fA-F]{2})*/;

/** 解密 QRC。数据不对时返回空字符串（和 lx 一样，当作没有这份歌词） */
export function decodeQrc(hex: string | null | undefined): string {
  if (!hex || hex.length % 2 !== 0) return '';
  const data = hexToBytes((HEX_PREFIX.exec(hex) as RegExpExecArray)[0]);
  if (!data.length) return '';

  const schedules = getDecryptSchedules();
  // 只解完整的 8 字节块，尾部不足一块的原样保留
  for (let i = 0; i + 8 <= data.length; i += 8) tripleDesDecryptBlock(data.subarray(i, i + 8), schedules);

  try {
    return utf8.decode(getPlatform().zip.inflate(data));
  } catch {
    return '';
  }
}
