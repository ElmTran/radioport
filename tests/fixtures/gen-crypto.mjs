/**
 * 生成 crypto.json：用 openssl 命令行（独立于 Node 的 crypto 实现）算出期望值。
 * 它定义了 platform.crypto 和沙箱原生函数的语义，Node 实现和 Kotlin 实现都要通过。
 * 用法：node tests/fixtures/gen-crypto.mjs
 */
import { execFileSync } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const dir = mkdtempSync(join(tmpdir(), 'rp-crypto-'));
const ossl = (args, input) => execFileSync('openssl', args, { input });
const b64 = (b) => Buffer.from(b).toString('base64');

// AES：Java 的 'AES' = ECB/PKCS5Padding；CBC 的 iv 不足 16 字节右侧补 0
const aes = [];
const aesCase = (name, data, key, iv, mode) => {
  const k = Buffer.from(key);
  const alg = `aes-${k.length * 8}-${mode === 'AES' ? 'ecb' : 'cbc'}`;
  const ivFixed = Buffer.alloc(16);
  Buffer.from(iv).copy(ivFixed, 0, 0, 16);
  const args = ['enc', `-${alg}`, '-K', k.toString('hex')];
  if (mode !== 'AES') args.push('-iv', ivFixed.toString('hex'));
  const out = ossl(args, Buffer.from(data));
  aes.push({ name, data: b64(data), key: b64(key), iv: iv === '' ? '' : b64(iv), mode, expected: b64(out) });
};
aesCase('ECB 128 kw 密钥', JSON.stringify({ a: 1, 中文: '值' }), Buffer.from('cFcnPcf6Kb85RC1y3V6M5A==', 'base64'), '', 'AES');
aesCase('ECB 128 eapi key', 'nobody/api/xxuse{}md5forencrypt', 'e82ckenh8dichen8', '', 'AES');
aesCase('CBC 128 wy presetKey', '{"s":"周杰伦","limit":"30"}', '0CoJUm6Qyw8W8jud', '0102030405060708', 'AES/CBC/PKCS7Padding');
aesCase('CBC 短 iv 补零', 'hello', '0123456789abcdef', 'short', 'AES/CBC/PKCS7Padding');
aesCase('ECB 256', 'x'.repeat(40), 'k'.repeat(32), '', 'AES');

// RSA NoPadding：wy 的公钥；输入左侧补 0 到模数长度
const wyKey = 'MIGfMA0GCSqGSIb3DQEBAQUAA4GNADCBiQKBgQDgtQn2JZ34ZC28NWYpAUd98iZ37BUrX/aKzmFbt7clFSs6sXqHauqKWqdtLkF2KexO40H1YTX8z2lSgBBOAxLsvaklV8k4cBFK9snQXE9/DDaFt6Rr7iVZMldczhC0JNgTz+SHXT6CBHuX3e9SdB1Ua44oncaTWz7OBGLbCiK45wIDAQAB';
const pem = join(dir, 'k.pem');
writeFileSync(pem, `-----BEGIN PUBLIC KEY-----\n${wyKey.match(/.{1,64}/g).join('\n')}\n-----END PUBLIC KEY-----\n`);
const rsa = [];
for (const [name, data] of [['16 字节密钥（weapi）', 'abcdefghijklmnop'], ['短输入', 'hi']]) {
  const padded = Buffer.concat([Buffer.alloc(128 - Buffer.byteLength(data)), Buffer.from(data)]);
  const out = ossl(['pkeyutl', '-encrypt', '-pubin', '-inkey', pem, '-pkeyopt', 'rsa_padding_mode:none'], padded);
  rsa.push({ name, data: b64(data), key: wyKey, padding: 'RSA/ECB/NoPadding', expected: b64(out) });
}

// MD5
const md5 = ['', 'abc', '周杰伦晴天', 'a+b c&d=e/f?'].map((text) => ({
  text,
  expected: ossl(['dgst', '-md5', '-r'], Buffer.from(text)).toString().split(' ')[0],
}));

// SHA-1（tx 的 zzc 签名）
const sha1 = ['', 'abc', '周杰伦晴天', '{"comm":{"ct":"11"}}'].map((text) => ({
  text,
  expected: ossl(['dgst', '-sha1', '-r'], Buffer.from(text)).toString().split(' ')[0],
}));

writeFileSync(new URL('./crypto.json', import.meta.url), JSON.stringify({ aes, rsa, md5, sha1 }, null, 2) + '\n');
console.log(`wrote aes=${aes.length} rsa=${rsa.length} md5=${md5.length} sha1=${sha1.length}`);
