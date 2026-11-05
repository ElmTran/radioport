/**
 * 曲库 SDK 的网络封装，只走 platform.http。
 *
 * 默认头和 form、JSON 的编码规则和 lx 的 request.js 一致（差分测试会比较请求头和请求体），
 * 不带 lx 的 bHh 校验头：那个头只有 lx 官方的 api-source 服务才看。
 */
import { getPlatform, type HttpMethod, type HttpResponse } from '../platform';

const DEFAULT_TIMEOUT = 15000;
const DEFAULT_HEADERS: Record<string, string> = {
  'user-agent': 'Mozilla/5.0 (Windows NT 10.0; WOW64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/69.0.3497.100 Safari/537.36',
  accept: 'application/json',
};

export type RequestOptions = {
  /** 默认 get；给了 form 或 json 时默认 post */
  method?: HttpMethod;
  headers?: Record<string, string>;
  form?: Record<string, string | number>;
  json?: unknown;
  /** 已编码好的请求体，原样发送 */
  body?: string | Uint8Array;
  timeout?: number;
  signal?: AbortSignal;
};

/** 平台返回的内容不对（不是网络问题）。retry 只重试这种错误 */
export class BadResponseError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'BadResponseError';
  }
}

export function encodeForm(form: Record<string, string | number>): string {
  return Object.entries(form)
    .map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(v)}`)
    .join('&');
}

function send(url: string, opts: RequestOptions, binary: boolean): Promise<HttpResponse> {
  const headers: Record<string, string> = { ...DEFAULT_HEADERS };
  for (const [k, v] of Object.entries(opts.headers ?? {})) headers[k.toLowerCase()] = v;

  const method = opts.method ?? (opts.form !== undefined || opts.json !== undefined ? 'post' : 'get');
  let body = opts.body;
  if (opts.form !== undefined) {
    body = encodeForm(opts.form);
    headers['content-type'] ??= 'application/x-www-form-urlencoded';
  } else if (opts.json !== undefined) {
    body = JSON.stringify(opts.json);
    headers['content-type'] ??= 'application/json';
  } else if (method === 'post') {
    headers['content-type'] ??= 'application/json';
  }

  return getPlatform().http.request({
    url,
    method,
    headers,
    body,
    binary,
    timeout: opts.timeout ?? DEFAULT_TIMEOUT,
    signal: opts.signal,
  });
}

export type TypedResponse<T> = Omit<HttpResponse, 'body'> & { body: T };

export async function requestText(url: string, opts: RequestOptions = {}): Promise<TypedResponse<string>> {
  return (await send(url, opts, false)) as TypedResponse<string>;
}

export async function requestBinary(url: string, opts: RequestOptions = {}): Promise<TypedResponse<Uint8Array>> {
  return (await send(url, opts, true)) as TypedResponse<Uint8Array>;
}

/** 响应体不是 JSON 时抛 BadResponseError */
export async function requestJson<T = any>(url: string, opts: RequestOptions = {}): Promise<TypedResponse<T>> {
  const resp = await requestText(url, opts);
  try {
    return { ...resp, body: JSON.parse(resp.body) as T };
  } catch {
    throw new BadResponseError(`响应不是 JSON：${url}`);
  }
}

export type RetryOptions = {
  /** 总共尝试几次，默认 3（和 lx 的 retryNum > 2 一致） */
  attempts?: number;
  /** true 时网络错误也重试。lx 的 kg、mg 是这样；其余平台只重试内容不对的情况 */
  network?: boolean;
};

export async function retry<T>(fn: () => Promise<T>, { attempts = 3, network = false }: RetryOptions = {}): Promise<T> {
  for (let i = 1; ; i++) {
    try {
      return await fn();
    } catch (e) {
      if (i >= attempts || (!network && !(e instanceof BadResponseError))) throw e;
    }
  }
}
