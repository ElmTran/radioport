/**
 * 音源脚本的 HTTP 代发（PRD §4.4）。行为对照 lx `src/core/init/userApi/request.js`：
 * - timeout 默认 13 秒，上限 60 秒（preload 已经截断过一次，这里再兜底）
 * - 默认 Accept: application/json，默认带桌面浏览器 UA，脚本给的头可以覆盖
 * - POST 且没给 Content-Type 时：form → urlencoded；formData → multipart；否则按 JSON
 * - 返回 { statusCode, statusMessage, headers, body, url, ok }；body 先尝试 JSON.parse
 * - binary 为 true 时，body 是 RN 的 Buffer 经 JSON 序列化后的样子：{ type: 'Buffer', data: [...] }
 *
 * 和 lx 的区别（都是 lx 移动版里会直接报错的情况，这里改成能用）：
 * - body 已经是字符串时不再 JSON.stringify 一次
 * - formData 编码成真正的 multipart（lx 移动版这里有 bug，会抛错）
 * - GET/HEAD 带 body 时忽略 body
 */
import { getPlatform, TimeoutError, type HttpMethod, type HttpRequest } from '../platform';
import { utf8 } from '../util/bytes';

export const DEFAULT_TIMEOUT = 13_000;
export const MAX_TIMEOUT = 60_000;
export const DEFAULT_UA =
  'Mozilla/5.0 (Windows NT 10.0; WOW64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/69.0.3497.100 Safari/537.36';

export type ScriptRequestOptions = {
  method?: string;
  headers?: Record<string, unknown>;
  body?: unknown;
  form?: Record<string, unknown>;
  formData?: Record<string, unknown>;
  binary?: boolean;
  timeout?: number;
};

export type ScriptResponse = {
  statusCode: number;
  statusMessage: string;
  headers: Record<string, string>;
  body: unknown;
  url: string;
  ok: boolean;
};

const encodeForm = (form: Record<string, unknown>) =>
  Object.entries(form)
    .map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(String(v))}`)
    .join('&');

function encodeMultipart(data: Record<string, unknown>): { body: string; boundary: string } {
  const boundary = `----radioport${Math.random().toString(16).slice(2)}`;
  const parts = Object.entries(data).map(
    ([k, v]) => `--${boundary}\r\nContent-Disposition: form-data; name="${k.replace(/"/g, '%22')}"\r\n\r\n${String(v)}\r\n`,
  );
  return { body: `${parts.join('')}--${boundary}--\r\n`, boundary };
}

export function buildScriptRequest(url: string, opts: ScriptRequestOptions = {}): HttpRequest {
  const method = String(opts.method ?? 'get').toLowerCase() as HttpMethod;
  const headers: Record<string, string> = { Accept: 'application/json' };
  for (const [k, v] of Object.entries(opts.headers ?? {})) if (v != null) headers[k] = String(v);

  let body: string | undefined;
  if (method === 'post' && !headers['Content-Type']) {
    if (opts.form) {
      headers['Content-Type'] = 'application/x-www-form-urlencoded';
      body = encodeForm(opts.form);
    } else if (opts.formData) {
      const m = encodeMultipart(opts.formData);
      headers['Content-Type'] = `multipart/form-data; boundary=${m.boundary}`;
      body = m.body;
    } else {
      headers['Content-Type'] = 'application/json';
    }
  }
  if (body === undefined && opts.body != null) {
    body = headers['Content-Type'] === 'application/json' && typeof opts.body !== 'string' ? JSON.stringify(opts.body) : String(opts.body);
  }
  if (method === 'get' || method === 'head') body = undefined;

  const timeout = typeof opts.timeout === 'number' && opts.timeout > 0 ? Math.min(opts.timeout, MAX_TIMEOUT) : DEFAULT_TIMEOUT;
  return {
    url,
    method,
    headers: { 'User-Agent': DEFAULT_UA, ...headers },
    body,
    timeout,
    binary: opts.binary === true,
  };
}

export async function performScriptRequest(url: string, opts: ScriptRequestOptions, signal?: AbortSignal): Promise<ScriptResponse> {
  const req = { ...buildScriptRequest(url, opts), signal };
  let resp;
  try {
    resp = await getPlatform().http.request(req);
  } catch (e) {
    // lx 里超时和取消都是 AbortController.abort()，脚本看到的错误信息是 'Aborted'
    if (e instanceof TimeoutError || (e as Error)?.name === 'AbortError') throw new Error('Aborted');
    throw e;
  }
  let body: unknown;
  if (req.binary) {
    const bytes = typeof resp.body === 'string' ? utf8.encode(resp.body) : resp.body;
    body = { type: 'Buffer', data: Array.from(bytes) };
  } else {
    const text = typeof resp.body === 'string' ? resp.body : utf8.decode(resp.body);
    try {
      body = JSON.parse(text);
    } catch {
      body = text;
    }
  }
  return {
    statusCode: resp.statusCode,
    statusMessage: resp.statusMessage,
    headers: resp.headers,
    body,
    url: resp.url,
    ok: resp.statusCode >= 200 && resp.statusCode < 300,
  };
}
