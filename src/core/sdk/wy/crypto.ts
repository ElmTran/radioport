/**
 * 网易云的三种接口加密，全部走 platform.crypto。参考 lx wy/utils/crypto.js
 * （它又来自 NeteaseCloudMusicApi 的 util/crypto.js）。
 * - weapi：网页版。两次 AES-CBC（固定密钥一次、随机密钥一次），随机密钥用 RSA 无填充加密后一起发
 * - eapi：客户端。`url-36cd479b6b5-JSON-36cd479b6b5-md5` 整体 AES-ECB，转大写 hex
 * - linuxapi：Linux 客户端。JSON 整体 AES-ECB，转大写 hex
 * 由 tests/sdk/replay.test.ts 比较请求体逐字节验证。
 */
import { AesMode, RsaPadding, getPlatform } from '../../platform';
import { base64ToBytes, bytesToBase64, bytesToHex, utf8 } from '../../util/bytes';

const b64 = (text: string): string => bytesToBase64(utf8.encode(text));

const IV = b64('0102030405060708');
const PRESET_KEY = b64('0CoJUm6Qyw8W8jud');
const LINUX_KEY = b64('rFgB&h#%2?^eDg:Q');
const EAPI_KEY = b64('e82ckenh8dichen8');
const PUBLIC_KEY =
  'MIGfMA0GCSqGSIb3DQEBAQUAA4GNADCBiQKBgQDgtQn2JZ34ZC28NWYpAUd98iZ37BUrX/aKzmFbt7clFSs6sXqHauqKWqdtLkF2KexO40H1YTX8z2lSgBBOAxLsvaklV8k4cBFK9snQXE9/DDaFt6Rr7iVZMldczhC0JNgTz+SHXT6CBHuX3e9SdB1Ua44oncaTWz7OBGLbCiK45wIDAQAB';
const RSA_BYTES = 128;

/** AES-ECB 后转大写 hex（eapi、linuxapi 用） */
function ecbHex(text: string, key: string): string {
  const cipher = getPlatform().crypto.aesEncrypt(b64(text), key, '', AesMode.ECB);
  return bytesToHex(base64ToBytes(cipher)).toUpperCase();
}

/**
 * 16 位随机密钥。lx 直接取 String(Math.random()) 的第 2–17 位，但随机数的十进制位数不够时
 * （约 7% 的概率）只有 15 位甚至更短，AES 会因为密钥长度不对而失败；这里右侧补 0 到 16 位。
 * 位数够的时候和 lx 完全一样（回放测试固定了 Math.random）。
 */
const secretKey = (): string => String(Math.random()).substring(2, 18).padEnd(16, '0');

export function weapi(data: unknown): { params: string; encSecKey: string } {
  const { crypto } = getPlatform();
  const key = secretKey();
  // 第一次加密的结果（base64 文本）当明文再加密一次
  const first = crypto.aesEncrypt(b64(JSON.stringify(data)), PRESET_KEY, IV, AesMode.CBC_PKCS7);
  const params = crypto.aesEncrypt(b64(first), b64(key), IV, AesMode.CBC_PKCS7);
  // RSA 无填充：明文是倒序的密钥，左侧补 0 到模数长度
  const plain = new Uint8Array(RSA_BYTES);
  plain.set(utf8.encode(key).reverse(), RSA_BYTES - key.length);
  const encSecKey = bytesToHex(base64ToBytes(crypto.rsaEncrypt(bytesToBase64(plain), PUBLIC_KEY, RsaPadding.None)));
  return { params, encSecKey };
}

export function linuxapi(data: unknown): { eparams: string } {
  return { eparams: ecbHex(JSON.stringify(data), LINUX_KEY) };
}

export function eapi(url: string, data: unknown): { params: string } {
  const text = typeof data === 'object' ? JSON.stringify(data) : String(data);
  const digest = getPlatform().crypto.md5(`nobody${url}use${text}md5forencrypt`);
  return { params: ecbHex(`${url}-36cd479b6b5-${text}-36cd479b6b5-${digest}`, EAPI_KEY) };
}
