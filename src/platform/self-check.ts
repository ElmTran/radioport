/**
 * 在真机上核对 lx-native 的加密和压缩（开发页的"加密自检"）。
 * 期望值和 Node 测试是同一份 tests/fixtures/crypto.json（openssl 算的），
 * 这样 Kotlin 实现和 Node 实现对照的是同一个标准。
 */
import { getPlatform, type AesMode, type RsaPadding } from '@/core/platform';
import { base64ToBytes, utf8 } from '@/core/util/bytes';

import fixtures from '../../tests/fixtures/crypto.json';

export type CheckResult = { name: string; ok: boolean; detail?: string };

/** 'zlib 压缩的 "第一句\n第二句\n"'，用 Node 的 zlib.deflateSync 生成 */
const ZLIB_SAMPLE = 'eJx7vmbNkx0NT/uXcj1fs+bJrh4QCwCRbg0L';
const ZLIB_TEXT = '第一句\n第二句\n';

function check(name: string, run: () => unknown, expected: unknown): CheckResult {
  try {
    const actual = run();
    return actual === expected ? { name, ok: true } : { name, ok: false, detail: `得到 ${String(actual).slice(0, 60)}` };
  } catch (e) {
    return { name, ok: false, detail: e instanceof Error ? e.message : String(e) };
  }
}

export function runSelfCheck(): CheckResult[] {
  const { crypto, zip } = getPlatform();
  const out: CheckResult[] = [];
  for (const c of fixtures.aes) {
    out.push(check(`AES 加密 ${c.name}`, () => crypto.aesEncrypt(c.data, c.key, c.iv, c.mode as AesMode), c.expected));
    out.push(check(`AES 解密 ${c.name}`, () => crypto.aesDecrypt(c.expected, c.key, c.iv, c.mode as AesMode), utf8.decode(base64ToBytes(c.data))));
  }
  for (const c of fixtures.rsa) {
    out.push(check(`RSA ${c.name}`, () => crypto.rsaEncrypt(c.data, c.key, c.padding as RsaPadding), c.expected));
  }
  for (const c of fixtures.md5) out.push(check(`MD5 ${JSON.stringify(c.text)}`, () => crypto.md5(c.text), c.expected));
  for (const c of fixtures.sha1) out.push(check(`SHA-1 ${JSON.stringify(c.text)}`, () => crypto.sha1(c.text), c.expected));

  const sample = base64ToBytes(ZLIB_SAMPLE);
  out.push(check('inflate', () => utf8.decode(zip.inflate(sample)), ZLIB_TEXT));
  out.push(check('inflate 末尾残缺（去掉校验和）', () => utf8.decode(zip.inflate(sample.subarray(0, sample.length - 4))), ZLIB_TEXT));
  out.push(check('deflateRaw → inflateRaw', () => utf8.decode(zip.inflateRaw(zip.deflateRaw(utf8.encode(ZLIB_TEXT)))), ZLIB_TEXT));
  return out;
}
