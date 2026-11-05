/**
 * platform.ts 的 RN 实现（TECH.md §3）。启动时调用一次 setPlatform(createRnPlatform())。
 *
 * - 网络：RN 的 fetch
 * - 加密、压缩：modules/lx-native（Kotlin），语义和 Node 版一致，期望值见 tests/fixtures/crypto.json
 * - 存储：MMKV
 * - 定时器：modules/lx-native 的原生定时器（见下面的 bgTimer）
 */
import Constants from 'expo-constants';
import { createMMKV } from 'react-native-mmkv';

import LxNative from '../../modules/lx-native';
import { setPlatform, TimeoutError, type Crypto, type HttpRequest, type HttpResponse, type Platform, type Timer, type Zip } from '@/core/platform';
import { base64ToBytes, bytesToBase64 } from '@/core/util/bytes';

/**
 * 后台也能按时触发的定时器。RN 的 setTimeout 由 JavaTimerManager 在每帧的 Choreographer 回调里检查，
 * App 退到后台（onHostPause）后帧回调就停了，定时器要等回到前台才触发：
 * 锁屏播放时音源的 20 秒超时、请求超时都会失效。这里改用原生主线程 Handler 计时，到期发 onTimer 事件。
 * Handler 按 uptime 计时，CPU 深度休眠时也不走：息屏时要按时触发，得有人持有唤醒锁，这一点还没有验证过。
 */
const bgCallbacks = new Map<number, () => void>();
let bgNextId = 1;
let bgListening = false;

const bgTimer: Timer = {
  setTimeout(fn, ms) {
    if (!bgListening) {
      bgListening = true;
      LxNative.addListener('onTimer', ({ id }) => {
        const cb = bgCallbacks.get(id);
        if (!cb) return;
        bgCallbacks.delete(id);
        cb();
      });
    }
    const id = bgNextId;
    // 原生那边是 Int
    bgNextId = bgNextId >= 0x7fffffff ? 1 : bgNextId + 1;
    bgCallbacks.set(id, fn);
    LxNative.timerStart(id, Math.max(0, ms));
    return id;
  },
  clearTimeout(handle) {
    if (typeof handle !== 'number' || !bgCallbacks.delete(handle)) return;
    LxNative.timerClear(handle);
  },
};

async function request(req: HttpRequest): Promise<HttpResponse> {
  if (req.body instanceof Uint8Array) throw new Error('暂不支持二进制请求体');
  const ac = new AbortController();
  let timedOut = false;
  const timer = bgTimer.setTimeout(() => {
    timedOut = true;
    ac.abort();
  }, req.timeout);
  const onAbort = () => ac.abort();
  req.signal?.addEventListener('abort', onAbort);
  try {
    const resp = await fetch(req.url, {
      method: (req.method ?? 'get').toUpperCase(),
      headers: req.headers,
      body: req.body,
      signal: ac.signal,
    });
    const headers: Record<string, string> = {};
    resp.headers.forEach((v, k) => {
      headers[k.toLowerCase()] = v;
    });
    const body = req.binary ? new Uint8Array(await resp.arrayBuffer()) : await resp.text();
    return { statusCode: resp.status, statusMessage: resp.statusText, headers, body, url: resp.url || req.url };
  } catch (e) {
    if (timedOut) throw new TimeoutError();
    throw e;
  } finally {
    bgTimer.clearTimeout(timer);
    req.signal?.removeEventListener('abort', onAbort);
  }
}

const crypto: Crypto = {
  aesEncrypt: (data, key, iv, mode) => LxNative.aesEncrypt(data, key, iv, mode),
  aesDecrypt: (data, key, iv, mode) => LxNative.aesDecrypt(data, key, iv, mode),
  rsaEncrypt: (data, key, padding) => LxNative.rsaEncrypt(data, key, padding),
  md5: (text) => LxNative.md5(text),
  sha1: (text) => LxNative.sha1(text),
};

const viaBase64 =
  (fn: (b64: string) => string) =>
  (data: Uint8Array): Uint8Array =>
    base64ToBytes(fn(bytesToBase64(data)));

const zip: Zip = {
  inflate: viaBase64(LxNative.inflate),
  inflateRaw: viaBase64(LxNative.inflateRaw),
  deflateRaw: viaBase64(LxNative.deflateRaw),
  gunzip: viaBase64(LxNative.gunzip),
};

export function createRnPlatform(): Platform {
  const kv = createMMKV({ id: 'radioport' });
  return {
    http: { request },
    crypto,
    zip,
    storage: {
      get: (k) => kv.getString(k),
      set: (k, v) => kv.set(k, v),
      delete: (k) => void kv.remove(k),
    },
    timer: bgTimer,
    appVersion: Constants.expoConfig?.version ?? '0.0.0',
    log: (level, ...args) => {
      if (level === 'debug' && !__DEV__) return;
      console[level === 'debug' ? 'log' : level](...args);
    },
  };
}

let installed = false;

/** 注入 RN 版 platform，可以重复调用。启动时不急着调，用到 core 的页面或服务再调 */
export function ensurePlatform(): void {
  if (installed) return;
  setPlatform(createRnPlatform());
  installed = true;
}
