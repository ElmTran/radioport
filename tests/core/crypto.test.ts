/**
 * platform.crypto 和沙箱原生函数的语义测试。期望值来自 openssl（tests/fixtures/gen-crypto.mjs），
 * Kotlin 版（modules/lx-native）也要对照同一份 crypto.json。
 */
import zlib from 'node:zlib';

import { describe, expect, it } from '@jest/globals';

import { AesMode, RsaPadding } from '@/core/platform';
import { createNativeUtils } from '@/core/source/native-utils';
import { base64ToBytes, bytesToBase64, bytesToHex, hexToBytes, utf8 } from '@/core/util/bytes';

import fixtures from '../fixtures/crypto.json';
import { createNodePlatform, nodeCryptoImpl } from '../support/node-platform';

describe('platform.zip（Node 实现）', () => {
  const zip = createNodePlatform().zip;
  const text = '第一句\n第二句\n'.repeat(40);
  const full = new Uint8Array(zlib.deflateSync(Buffer.from(text)));

  it('完整数据正常解压', () => {
    expect(utf8.decode(zip.inflate(full))).toBe(text);
    expect(utf8.decode(zip.inflateRaw(zip.deflateRaw(utf8.encode(text))))).toBe(text);
  });

  it('末尾残缺时返回已经解出的部分，不报错', () => {
    // 去掉末尾的 adler32 校验：内容其实是完整的
    expect(utf8.decode(zip.inflate(full.subarray(0, full.length - 4)))).toBe(text);
    const raw = zip.deflateRaw(utf8.encode(text));
    const partial = utf8.decode(zip.inflateRaw(raw.subarray(0, raw.length - 2)));
    expect(text.startsWith(partial.replace(/�+$/, ''))).toBe(true);
  });
});

describe('bytes 工具', () => {
  it('base64 往返，和 Node Buffer 一致', () => {
    for (const n of [0, 1, 2, 3, 4, 5, 255, 256]) {
      const bytes = new Uint8Array(n).map((_, i) => (i * 37 + 11) & 0xff);
      const b64 = bytesToBase64(bytes);
      expect(b64).toBe(Buffer.from(bytes).toString('base64'));
      expect(Array.from(base64ToBytes(b64))).toEqual(Array.from(bytes));
    }
  });

  it('base64 解码忽略空白，接受 URL-safe', () => {
    expect(utf8.decode(base64ToBytes('aGVs\nbG8='))).toBe('hello');
    expect(Array.from(base64ToBytes('-_8'))).toEqual([251, 255]);
    expect(() => base64ToBytes('a*b')).toThrow();
  });

  it('hex 往返', () => {
    expect(bytesToHex(hexToBytes('00ff10ab'))).toBe('00ff10ab');
  });
});

describe('platform.crypto（Node 实现）对照 openssl', () => {
  for (const c of fixtures.aes) {
    it(`AES ${c.name}`, () => {
      expect(nodeCryptoImpl.aesEncrypt(c.data, c.key, c.iv, c.mode as AesMode)).toBe(c.expected);
      expect(nodeCryptoImpl.aesDecrypt(c.expected, c.key, c.iv, c.mode as AesMode)).toBe(utf8.decode(base64ToBytes(c.data)));
    });
  }

  for (const c of fixtures.rsa) {
    it(`RSA ${c.name}`, () => {
      expect(nodeCryptoImpl.rsaEncrypt(c.data, c.key, c.padding as RsaPadding)).toBe(c.expected);
    });
  }

  it('RSA 公钥可以带 PEM 头尾和换行', () => {
    const c = fixtures.rsa[0]!;
    const pem = `-----BEGIN PUBLIC KEY-----\n${c.key.match(/.{1,64}/g)!.join('\n')}\n-----END PUBLIC KEY-----`;
    expect(nodeCryptoImpl.rsaEncrypt(c.data, pem, RsaPadding.None)).toBe(c.expected);
  });

  for (const c of fixtures.md5) {
    it(`MD5 ${JSON.stringify(c.text)}`, () => {
      expect(nodeCryptoImpl.md5(c.text)).toBe(c.expected);
    });
  }

  for (const c of fixtures.sha1) {
    it(`SHA-1 ${JSON.stringify(c.text)}`, () => {
      expect(nodeCryptoImpl.sha1(c.text)).toBe(c.expected);
    });
  }
});

describe('沙箱原生函数（QuickJS.java 的语义）', () => {
  const u = createNativeUtils(nodeCryptoImpl);

  it('str2b64 按 UTF-8 编码', () => {
    expect(u.str2b64('中')).toBe('5Lit');
  });

  it('b642buf 返回 Java 有符号字节', () => {
    expect(u.b642buf('SP8=')).toBe('[72,-1]');
    expect(u.b642buf('')).toBe('[]');
  });

  it('str2md5 先 URL 解码', () => {
    const c = fixtures.md5[3]!;
    expect(u.str2md5(encodeURIComponent(c.text))).toBe(c.expected);
  });

  it('aes / rsa 转发到 platform.crypto', () => {
    const a = fixtures.aes[2]!;
    expect(u.aesEncrypt(a.data, a.key, a.iv, a.mode)).toBe(a.expected);
    const r = fixtures.rsa[0]!;
    expect(u.rsaEncrypt(r.data, r.key, r.padding)).toBe(r.expected);
  });

  it('出错时返回空字符串，不抛错', () => {
    expect(u.aesEncrypt('aGk=', 'c2hvcnQ=', '', AesMode.ECB)).toBe('');
    expect(u.b642buf('*')).toBe('');
    expect(u.str2md5('%E4%')).toBe('');
  });
});
