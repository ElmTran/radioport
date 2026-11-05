/**
 * 在 Node 里直接运行 lx 的 musicSdk 源码，把它发出的请求和解析结果录下来。
 * 生成的 fixture 由 tests/sdk/replay.test.ts 回放，要求我们的实现发出一样的请求、算出一样的结果。
 *
 * lx 的 RN 依赖在这里打桩：
 * - request.js → 这里的 httpFetch，语义对齐 lx 的 handleRequestData，但不带 bHh 头
 * - crypto 原生模块 → Node crypto
 * - 时钟和 Math.random 固定，这样签名可以逐字节比较
 */
import nodeCrypto from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { existsSync, statSync } from 'node:fs';
import { createRequire, registerHooks } from 'node:module';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

export const LX_ROOT = process.env.LX_REPO ?? join(homedir(), 'code/lx-music-mobile');
const LX_SRC = join(LX_ROOT, 'src');
const LX_SRC_URL = pathToFileURL(LX_SRC).href;
const HARNESS_URL = import.meta.url;

/** 固定的随机数：足够多的小数位（wy 的 secretKey 要取 16 位），和时钟一起写进 fixture */
export const RANDOM = 0.1234567890123456;

// ---------------------------------------------------------------- 时钟和随机数

process.env.TZ = 'Asia/Shanghai';

export const NOW = Date.now();
const RealDate = Date;
globalThis.Date = class extends RealDate {
  constructor(...args) {
    if (args.length) super(...args);
    else super(NOW);
  }
  static now() {
    return NOW;
  }
};
Math.random = () => RANDOM;

// ---------------------------------------------------------------- 模块桩

const md5 = (s) => nodeCrypto.createHash('md5').update(s, 'utf8').digest('hex');

function aesAlg(key, mode) {
  return `aes-${key.length * 8}-${mode === 'AES' ? 'ecb' : 'cbc'}`;
}
function fixIv(ivB64) {
  const iv = Buffer.alloc(16);
  Buffer.from(ivB64, 'base64').copy(iv, 0, 0, 16);
  return iv;
}

globalThis.__lxStubs = {
  md5,
  aesEncryptSync(data, keyB64, ivB64, mode) {
    const key = Buffer.from(keyB64, 'base64');
    const c = nodeCrypto.createCipheriv(aesAlg(key, mode), key, mode === 'AES' ? null : fixIv(ivB64));
    return Buffer.concat([c.update(Buffer.from(data, 'base64')), c.final()]).toString('base64');
  },
  aesDecryptSync(data, keyB64, ivB64, mode) {
    const key = Buffer.from(keyB64, 'base64');
    const d = nodeCrypto.createDecipheriv(aesAlg(key, mode), key, mode === 'AES' ? null : fixIv(ivB64));
    return Buffer.concat([d.update(Buffer.from(data, 'base64')), d.final()]).toString('utf8');
  },
  rsaEncryptSync(data, publicKey) {
    const body = publicKey.replace(/-----[^-]+-----/g, '').replace(/\s+/g, '');
    const pem = `-----BEGIN PUBLIC KEY-----\n${body.match(/.{1,64}/g).join('\n')}\n-----END PUBLIC KEY-----\n`;
    const key = nodeCrypto.createPublicKey(pem);
    const size = key.asymmetricKeyDetails.modulusLength / 8;
    const buf = Buffer.from(data, 'base64');
    const padded = Buffer.concat([Buffer.alloc(size - buf.length), buf]);
    return nodeCrypto.publicEncrypt({ key, padding: nodeCrypto.constants.RSA_NO_PADDING }, padded).toString('base64');
  },
  sha1: (s) => nodeCrypto.createHash('sha1').update(s, 'utf8').digest('hex'),
};

const STUB_SOURCE = {
  crypto: `
    const s = globalThis.__lxStubs;
    export const AES_MODE = { CBC_128_PKCS7Padding: 'AES/CBC/PKCS7Padding', ECB_128_NoPadding: 'AES' };
    export const RSA_PADDING = { OAEPWithSHA1AndMGF1Padding: 'RSA/ECB/OAEPWithSHA1AndMGF1Padding', NoPadding: 'RSA/ECB/NoPadding' };
    export const aesEncryptSync = s.aesEncryptSync;
    export const aesDecryptSync = s.aesDecryptSync;
    export const rsaEncryptSync = s.rsaEncryptSync;
    export const hashSHA1 = async (t) => s.sha1(t);
  `,
  request: `
    export const httpFetch = (url, options = { method: 'get' }) => ({
      promise: globalThis.__lxHttp(url, options),
      cancelHttp() {},
    });
    export const httpGet = (url, options, cb) => {
      if (typeof options === 'function') { cb = options; options = {}; }
      globalThis.__lxHttp(url, options).then((r) => cb(null, r, r.body), (e) => cb(e));
      return () => {};
    };
  `,
  apiSource: `
    export const apis = () => { throw new Error('harness 不支持 lx 的 api-source'); };
    export const supportQuality = {};
  `,
  md5: `export const stringMd5 = globalThis.__lxStubs.md5;`,
  base64: `
    export const btoa = (s) => Buffer.from(s, 'binary').toString('base64');
    export const atob = (s) => Buffer.from(s, 'base64').toString('binary');
  `,
  timer: `export default { setTimeout, clearTimeout };`,
};

const BARE_STUBS = {
  'react-native-quick-md5': 'md5',
  'react-native-quick-base64': 'base64',
  'react-native-background-timer': 'timer',
};
const PATH_STUBS = {
  [join(LX_SRC, 'utils/nativeModules/crypto.ts')]: 'crypto',
  [join(LX_SRC, 'utils/request.js')]: 'request',
  [join(LX_SRC, 'utils/musicSdk/api-source.js')]: 'apiSource',
};

function resolveLxPath(base) {
  const candidates = [base, `${base}.js`, `${base}.ts`, join(base, 'index.js'), join(base, 'index.ts')];
  return candidates.find((c) => existsSync(c) && statSync(c).isFile()) ?? null;
}

const isLxUrl = (u) => typeof u === 'string' && u.startsWith(LX_SRC_URL);

registerHooks({
  resolve(spec, ctx, next) {
    if (BARE_STUBS[spec]) return { url: `lxstub:${BARE_STUBS[spec]}`, shortCircuit: true };
    if (isLxUrl(ctx.parentURL)) {
      let base = null;
      if (spec.startsWith('.')) base = join(dirname(fileURLToPath(ctx.parentURL)), spec);
      else if (spec.startsWith('@/')) base = join(LX_SRC, spec.slice(2));
      if (base) {
        const file = resolveLxPath(base);
        if (!file) throw new Error(`harness 找不到 lx 模块：${spec}（来自 ${ctx.parentURL}）`);
        if (PATH_STUBS[file]) return { url: `lxstub:${PATH_STUBS[file]}`, shortCircuit: true };
        return { url: pathToFileURL(file).href, shortCircuit: true };
      }
      // lx 仓库没装依赖，he、pako 从本仓库的 node_modules 解析
      return next(spec, { ...ctx, parentURL: HARNESS_URL });
    }
    return next(spec, ctx);
  },
  load(url, ctx, next) {
    if (url.startsWith('lxstub:')) {
      return { format: 'module', source: STUB_SOURCE[url.slice('lxstub:'.length)], shortCircuit: true };
    }
    if (isLxUrl(url)) {
      const loaded = next(url, { ...ctx, format: url.endsWith('.ts') ? 'module-typescript' : url.includes('/vendors/') ? 'commonjs' : 'module' });
      if (url.endsWith('.js') && !url.includes('/vendors/')) {
        // lx 个别文件混用 require 和 export
        const source = `const require = globalThis.__lxRequire;\n${loaded.source}`;
        return { ...loaded, format: 'module', source };
      }
      return loaded;
    }
    return next(url, ctx);
  },
});

globalThis.__lxRequire = createRequire(HARNESS_URL);

// ---------------------------------------------------------------- HTTP

const DEFAULT_HEADERS = {
  'user-agent': 'Mozilla/5.0 (Windows NT 10.0; WOW64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/69.0.3497.100 Safari/537.36',
};

/** lx 的 handleRequestData，去掉 bHh。头名统一小写，后写的覆盖先写的 */
function buildRequest(url, { method = 'get', headers = {}, form, body, binary }) {
  const merged = { ...DEFAULT_HEADERS, accept: 'application/json' };
  for (const [k, v] of Object.entries(headers)) {
    if (k === '624868746c') continue;
    // lx 个别平台把头写成数字（kg 的 'KG-RC': 1），真正发出去时都是字符串
    merged[k.toLowerCase()] = String(v);
  }
  const hasContentType = headers['Content-Type'] !== undefined || headers['content-type'] !== undefined;
  let finalBody = body;
  if (method.toLowerCase() === 'post' && !hasContentType) {
    if (form) {
      merged['content-type'] = 'application/x-www-form-urlencoded';
      finalBody = Object.entries(form)
        .map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(v)}`)
        .join('&');
    } else {
      merged['content-type'] = 'application/json';
    }
  }
  if (merged['content-type'] === 'application/json' && finalBody) finalBody = JSON.stringify(finalBody);
  return { url, method: method.toLowerCase(), headers: merged, body: finalBody ?? null, binary: !!binary };
}

const KEEP_RESPONSE_HEADERS = ['content-type', 'location'];

function pickHeaders(headers) {
  const out = {};
  for (const k of KEEP_RESPONSE_HEADERS) if (headers[k] !== undefined) out[k] = headers[k];
  return out;
}

/** 把 JSON 里的长数组截短，fixture 才不会太大。lx 和我们的实现看到的是截短后的同一份数据 */
export function trimArrays(value, limit) {
  if (Array.isArray(value)) return value.slice(0, limit).map((v) => trimArrays(v, limit));
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, trimArrays(v, limit)]));
  }
  return value;
}

function shrinkText(text, limit) {
  try {
    return JSON.stringify(trimArrays(JSON.parse(text), limit));
  } catch {
    return text;
  }
}

/**
 * 跑一个 lx 调用并录下所有请求。
 * - mock(req)：返回 { statusCode?, body, headers?, url? } 就不走网络；歌词等不适合进 git 的内容用它造假数据
 * - shrink(text, req)：自定义截短，比如先解密再截再加密；默认按 JSON 截到 trim 个元素
 */
export async function record(fn, { mock, shrink, trim = 3 } = {}) {
  const requests = [];
  globalThis.__lxHttp = async (url, options) => {
    const req = buildRequest(url, options);
    let resp;
    const mocked = mock?.(req);
    if (mocked) {
      // mocked.url：模拟跳转后的最终地址（短链）
      resp = { statusCode: mocked.statusCode ?? 200, statusMessage: 'OK', headers: mocked.headers ?? {}, url: mocked.url ?? url, body: mocked.body };
    } else {
      const r = await fetch(url, { method: req.method.toUpperCase(), headers: req.headers, body: req.body ?? undefined, redirect: 'follow' });
      const headers = {};
      r.headers.forEach((v, k) => {
        headers[k.toLowerCase()] = v;
      });
      const body = req.binary ? Buffer.from(await r.arrayBuffer()) : await r.text();
      resp = { statusCode: r.status, statusMessage: r.statusText, headers, url: r.url, body };
    }
    let body = resp.body;
    if (!req.binary) body = shrink ? shrink(body, req) : shrinkText(body, trim);
    requests.push({
      method: req.method,
      url: req.url,
      headers: req.headers,
      body: req.body,
      binary: req.binary,
      response: {
        statusCode: resp.statusCode,
        statusMessage: resp.statusMessage,
        headers: pickHeaders(resp.headers),
        url: resp.url,
        encoding: req.binary ? 'base64' : 'utf8',
        body: req.binary ? Buffer.from(body).toString('base64') : body,
      },
    });
    // lx 的 fetchData：能解析成 JSON 就给对象，否则给文本
    let parsed = body;
    if (!req.binary) {
      try {
        parsed = JSON.parse(body);
      } catch {
        // 保留文本
      }
    } else {
      parsed = Buffer.from(body);
    }
    return { statusCode: resp.statusCode, statusMessage: resp.statusMessage, headers: resp.headers, url: resp.url, ok: resp.statusCode < 400, body: parsed };
  };
  try {
    return { output: await fn(), requests };
  } catch (e) {
    return { requests, error: e.message ?? String(e) };
  }
}

// ---------------------------------------------------------------- 加载 lx

export const loadLx = (rel) => import(pathToFileURL(join(LX_SRC, rel)).href);

export function lxRevision() {
  try {
    return execFileSync('git', ['-C', LX_ROOT, 'rev-parse', '--short', 'HEAD']).toString().trim();
  } catch {
    return 'unknown';
  }
}
