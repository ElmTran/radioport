/**
 * 音源沙箱里的原生函数（PRD §4.2 的表）。语义和 lx 的 QuickJS.java 一致：
 * 出错时返回空字符串而不是抛错（Java 版就是这样，脚本可能依赖这个行为）。
 *
 * Node 测试的沙箱直接用这里的实现；Android 的 lx-native 用 Kotlin 实现同样的语义，
 * 两边都要通过 tests/fixtures/crypto.json。
 */
import type { AesMode, Crypto, RsaPadding } from '../platform';
import { base64ToBytes, bytesToBase64, utf8 } from '../util/bytes';

export type NativeUtils = {
  /** UTF-8 字符串 → base64 */
  str2b64(str: string): string;
  /** base64 → Java 有符号字节的 JSON 数组字符串，比如 "[72,-1]" */
  b642buf(b64: string): string;
  /** 入参已被 encodeURIComponent：先 URL 解码，再算 MD5 hex */
  str2md5(encoded: string): string;
  aesEncrypt(dataB64: string, keyB64: string, ivB64: string, mode: string): string;
  rsaEncrypt(dataB64: string, key: string, padding: string): string;
};

export function createNativeUtils(crypto: Crypto, log?: (msg: string) => void): NativeUtils {
  const safe = <A extends unknown[]>(name: string, fn: (...a: A) => string) => (...a: A): string => {
    try {
      return fn(...a);
    } catch (e) {
      log?.(`utils_${name} error: ${(e as Error).message}`);
      return '';
    }
  };
  return {
    str2b64: safe('str2b64', (str: string) => bytesToBase64(utf8.encode(String(str)))),
    b642buf: safe('b642buf', (b64: string) => {
      const bytes = base64ToBytes(String(b64));
      return `[${Array.from(bytes, (b) => (b > 127 ? b - 256 : b)).join(',')}]`;
    }),
    str2md5: safe('str2md5', (encoded: string) => crypto.md5(decodeURIComponent(String(encoded)))),
    aesEncrypt: safe('aes_encrypt', (data: string, key: string, iv: string, mode: string) =>
      crypto.aesEncrypt(data, key, iv, mode as AesMode),
    ),
    rsaEncrypt: safe('rsa_encrypt', (data: string, key: string, padding: string) => crypto.rsaEncrypt(data, key, padding as RsaPadding)),
  };
}
