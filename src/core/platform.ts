/**
 * 平台能力注入（TECH.md §3、AGENTS.md 规则 2）。
 *
 * src/core 里的代码只通过这里拿网络、加密、压缩、存储和定时器，
 * 这样同一份 core 能在 Node（测试）和 RN（App）里跑。
 *
 * - Node 实现：tests/support/node-platform.ts
 * - RN 实现：src/platform/（加密和 gzip 走 modules/lx-native）
 *
 * 启动时调用一次 setPlatform()，之后 core 里用 getPlatform() 取。
 */

// ---------------------------------------------------------------- HTTP

export type HttpMethod = 'get' | 'post' | 'put' | 'delete' | 'head' | 'patch';

export type HttpRequest = {
  url: string;
  method?: HttpMethod;
  headers?: Record<string, string>;
  /** 已经编码好的请求体。form、JSON 的编码由调用方（request.ts）负责 */
  body?: string | Uint8Array;
  /** 毫秒，由调用方给出；实现方到时必须中止并以 TimeoutError 失败 */
  timeout: number;
  /** true 时 body 以字节返回 */
  binary?: boolean;
  /** 可选的中止信号；中止时以 AbortError 失败 */
  signal?: AbortSignal;
};

export type HttpResponse = {
  statusCode: number;
  statusMessage: string;
  /** 头名一律小写；同名多值用 ', ' 连接 */
  headers: Record<string, string>;
  /** binary 为 true 时是 Uint8Array，否则是按 UTF-8 解码的字符串 */
  body: string | Uint8Array;
  /** 跟随重定向后的最终地址 */
  url: string;
};

export type Http = {
  request(req: HttpRequest): Promise<HttpResponse>;
};

// ---------------------------------------------------------------- 加密

/**
 * 和 lx 的 CryptoModule（Java）语义一致，曲库 SDK 和音源沙箱共用。
 * 所有入参出参都是 base64 字符串，全部同步——lx 的 SDK 是同步调用的。
 */
export enum AesMode {
  /** 'AES/CBC/PKCS7Padding'：iv 不足 16 字节时右侧补 0，超过时截断 */
  CBC_PKCS7 = 'AES/CBC/PKCS7Padding',
  /** 'AES'：Java 默认即 AES/ECB/PKCS5Padding。lx 命名为 ECB_128_NoPadding，但实际有 PKCS 填充 */
  ECB = 'AES',
}

export enum RsaPadding {
  OAEP_SHA1 = 'RSA/ECB/OAEPWithSHA1AndMGF1Padding',
  None = 'RSA/ECB/NoPadding',
}

export type Crypto = {
  /** 返回 base64 密文。ivB64 为空字符串时不使用 iv（ECB） */
  aesEncrypt(dataB64: string, keyB64: string, ivB64: string, mode: AesMode): string;
  /** 返回按 UTF-8 解码的明文字符串（和 lx 一致，不是 base64） */
  aesDecrypt(dataB64: string, keyB64: string, ivB64: string, mode: AesMode): string;
  /** publicKey 为 PEM 去掉首尾行后的 base64；返回 base64 密文 */
  rsaEncrypt(dataB64: string, publicKey: string, padding: RsaPadding): string;
  /** 返回小写 hex。输入按 UTF-8 编码 */
  md5(text: string): string;
  /** 返回小写 hex。输入按 UTF-8 编码。tx 的请求签名要用 */
  sha1(text: string): string;
};

// ---------------------------------------------------------------- 压缩

/**
 * inflate 和 inflateRaw 能容忍末尾残缺的数据，返回已经解出来的部分（和 lx 用的 pako 一样）：
 * 平台偶尔给出截断的歌词，宁可显示前面的部分也不要整首失败。
 */
export type Zip = {
  inflate(data: Uint8Array): Uint8Array;
  inflateRaw(data: Uint8Array): Uint8Array;
  deflateRaw(data: Uint8Array): Uint8Array;
  gunzip(data: Uint8Array): Uint8Array;
};

// ---------------------------------------------------------------- 存储

/** 简单的键值存储，对应 RN 的 MMKV、Node 的内存 Map */
export type KeyValueStore = {
  get(key: string): string | undefined;
  set(key: string, value: string): void;
  delete(key: string): void;
};

// ---------------------------------------------------------------- 定时器

/** 后台可靠的定时器。RN 端在播放服务存活时也要能触发 */
export type Timer = {
  setTimeout(fn: () => void, ms: number): unknown;
  clearTimeout(handle: unknown): void;
};

// ---------------------------------------------------------------- 汇总

export type Platform = {
  http: Http;
  crypto: Crypto;
  zip: Zip;
  storage: KeyValueStore;
  timer: Timer;
  /** App 版本号，比如 '0.1.0'。部分平台请求头需要 */
  appVersion: string;
  log(level: 'debug' | 'info' | 'warn' | 'error', ...args: unknown[]): void;
};

let current: Platform | null = null;

export function setPlatform(p: Platform): void {
  current = p;
}

export function getPlatform(): Platform {
  if (!current) throw new Error('platform 未注入：启动时先调用 setPlatform()');
  return current;
}

export class TimeoutError extends Error {
  constructor(message = '请求超时') {
    super(message);
    this.name = 'TimeoutError';
  }
}
