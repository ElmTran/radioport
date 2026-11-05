/**
 * Node 版 platform（测试用）。加密语义对齐 lx 的 Java 实现（crypto/AES.java、RSA.java）：
 * - 'AES' 模式就是 Java 默认的 AES/ECB/PKCS5Padding
 * - CBC 的 iv 不足 16 字节右侧补 0，超过截断
 * - RSA NoPadding：输入短于模数时左侧补 0（Java 把输入当大整数处理）
 */
import nodeCrypto from 'node:crypto';
import zlib from 'node:zlib';

import { AesMode, RsaPadding, TimeoutError, type Crypto, type HttpRequest, type HttpResponse, type Platform } from '@/core/platform';

function aesAlgorithm(key: Buffer, mode: AesMode): string {
  if (![16, 24, 32].includes(key.length)) throw new Error(`AES 密钥长度不对：${key.length}`);
  return `aes-${key.length * 8}-${mode === AesMode.ECB ? 'ecb' : 'cbc'}`;
}

function fixIv(ivB64: string): Buffer {
  const iv = Buffer.alloc(16);
  Buffer.from(ivB64, 'base64').copy(iv, 0, 0, 16);
  return iv;
}

export const nodeCryptoImpl: Crypto = {
  aesEncrypt(dataB64, keyB64, ivB64, mode) {
    const key = Buffer.from(keyB64, 'base64');
    const alg = aesAlgorithm(key, mode);
    const c = nodeCrypto.createCipheriv(alg, key, mode === AesMode.ECB ? null : fixIv(ivB64));
    return Buffer.concat([c.update(Buffer.from(dataB64, 'base64')), c.final()]).toString('base64');
  },
  aesDecrypt(dataB64, keyB64, ivB64, mode) {
    const key = Buffer.from(keyB64, 'base64');
    const alg = aesAlgorithm(key, mode);
    const d = nodeCrypto.createDecipheriv(alg, key, mode === AesMode.ECB ? null : fixIv(ivB64));
    return Buffer.concat([d.update(Buffer.from(dataB64, 'base64')), d.final()]).toString('utf8');
  },
  rsaEncrypt(dataB64, publicKey, padding) {
    const body = publicKey.replace(/-----[^-]+-----/g, '').replace(/\s+/g, '');
    const pem = `-----BEGIN PUBLIC KEY-----\n${body.match(/.{1,64}/g)?.join('\n')}\n-----END PUBLIC KEY-----\n`;
    const key = nodeCrypto.createPublicKey(pem);
    let data = Buffer.from(dataB64, 'base64');
    if (padding === RsaPadding.None) {
      const size = (key.asymmetricKeyDetails?.modulusLength ?? 1024) / 8;
      if (data.length > size) throw new Error('RSA 输入超过模数长度');
      data = Buffer.concat([Buffer.alloc(size - data.length), data]);
      return nodeCrypto.publicEncrypt({ key, padding: nodeCrypto.constants.RSA_NO_PADDING }, data).toString('base64');
    }
    return nodeCrypto.publicEncrypt({ key, padding: nodeCrypto.constants.RSA_PKCS1_OAEP_PADDING, oaepHash: 'sha1' }, data).toString('base64');
  },
  md5: (text) => nodeCrypto.createHash('md5').update(text, 'utf8').digest('hex'),
  sha1: (text) => nodeCrypto.createHash('sha1').update(text, 'utf8').digest('hex'),
};

async function request(req: HttpRequest): Promise<HttpResponse> {
  const ac = new AbortController();
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    ac.abort();
  }, req.timeout);
  const onAbort = () => ac.abort();
  req.signal?.addEventListener('abort', onAbort);
  try {
    const resp = await fetch(req.url, {
      method: (req.method ?? 'get').toUpperCase(),
      headers: req.headers,
      body: req.body as BodyInit | undefined,
      signal: ac.signal,
      redirect: 'follow',
    });
    const headers: Record<string, string> = {};
    resp.headers.forEach((v, k) => {
      headers[k.toLowerCase()] = v;
    });
    const body = req.binary ? new Uint8Array(await resp.arrayBuffer()) : await resp.text();
    return { statusCode: resp.status, statusMessage: resp.statusText, headers, body, url: resp.url };
  } catch (e) {
    if (timedOut) throw new TimeoutError();
    throw e;
  } finally {
    clearTimeout(timer);
    req.signal?.removeEventListener('abort', onAbort);
  }
}

export function createNodePlatform(overrides: Partial<Platform> = {}): Platform {
  const store = new Map<string, string>();
  return {
    http: { request },
    crypto: nodeCryptoImpl,
    zip: {
      // Z_SYNC_FLUSH：数据末尾残缺时返回已解出的部分，不报错（见 platform.ts 的 Zip）
      inflate: (d) => new Uint8Array(zlib.inflateSync(d, { finishFlush: zlib.constants.Z_SYNC_FLUSH })),
      inflateRaw: (d) => new Uint8Array(zlib.inflateRawSync(d, { finishFlush: zlib.constants.Z_SYNC_FLUSH })),
      deflateRaw: (d) => new Uint8Array(zlib.deflateRawSync(d)),
      gunzip: (d) => new Uint8Array(zlib.gunzipSync(d)),
    },
    storage: {
      get: (k) => store.get(k),
      set: (k, v) => void store.set(k, v),
      delete: (k) => void store.delete(k),
    },
    timer: {
      setTimeout: (fn, ms) => setTimeout(fn, ms),
      clearTimeout: (h) => clearTimeout(h as ReturnType<typeof setTimeout>),
    },
    appVersion: '0.1.0',
    log: (level, ...args) => {
      if (level === 'error' || process.env.RADIOPORT_DEBUG) console.log(`[${level}]`, ...args);
    },
    ...overrides,
  };
}
