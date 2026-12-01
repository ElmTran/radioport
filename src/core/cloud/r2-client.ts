/**
 * Cloudflare R2 客户端（S3 兼容 Path-Style API）。
 *
 * 只依赖 platform.http 与纯 TS 的 sigv4，不依赖任何 RN / Node 特定 API。
 */
import { getPlatform } from '../platform';
import { encodeRfc3986, presignUrl, signRequest, type SigV4Credentials } from './sigv4';

export type R2Config = {
  accountId: string;
  bucket: string;
  accessKeyId: string;
  secretAccessKey: string;
  /** 可选自定义端点（测试或代理用），默认 https://<accountId>.r2.cloudflarestorage.com */
  endpoint?: string;
};

export type JsonGetResult<T> =
  | { status: 'ok'; data: T; etag: string | null }
  | { status: 'not-modified' }
  | { status: 'not-found' };

export type JsonPutResult =
  | { status: 'ok'; etag: string | null }
  | { status: 'precondition-failed' };

const REQUEST_TIMEOUT_MS = 15_000;
const DEFAULT_GET_EXPIRES_SEC = 3600;
const DEFAULT_PUT_EXPIRES_SEC = 900;

export function normalizeR2Config(raw: Partial<R2Config>): R2Config {
  return {
    accountId: (raw.accountId ?? '').trim(),
    bucket: (raw.bucket ?? '').trim(),
    accessKeyId: (raw.accessKeyId ?? '').trim(),
    secretAccessKey: (raw.secretAccessKey ?? '').trim(),
    endpoint: raw.endpoint?.trim() || undefined,
  };
}

export function isValidR2Config(cfg: Partial<R2Config> | null | undefined): cfg is R2Config {
  if (!cfg) return false;
  const n = normalizeR2Config(cfg);
  return !!(n.bucket && n.accessKeyId && n.secretAccessKey && (n.accountId || n.endpoint));
}

export class R2Error extends Error {
  constructor(
    message: string,
    readonly statusCode?: number,
  ) {
    super(message);
    this.name = 'R2Error';
  }
}

export class R2Client {
  private readonly cfg: R2Config;
  private readonly creds: SigV4Credentials;
  private readonly origin: string;

  constructor(
    config: R2Config,
    private readonly now: () => Date = () => new Date(),
  ) {
    this.cfg = normalizeR2Config(config);
    if (!isValidR2Config(this.cfg)) throw new R2Error('R2 配置不完整');
    this.creds = {
      accessKeyId: this.cfg.accessKeyId,
      secretAccessKey: this.cfg.secretAccessKey,
      region: 'auto',
      service: 's3',
    };
    this.origin = (this.cfg.endpoint ?? `https://${this.cfg.accountId}.r2.cloudflarestorage.com`).replace(/\/+$/, '');
  }

  /** 拼出 Path-Style 的对象 URL；key 为空时指向桶本身 */
  objectUrl(key = ''): string {
    const bucketSeg = encodeRfc3986(this.cfg.bucket, true);
    const trimmed = key.replace(/^\/+/, '');
    if (!trimmed) return `${this.origin}/${bucketSeg}`;
    const encodedKey = trimmed
      .split('/')
      .map((s) => encodeRfc3986(s, true))
      .join('/');
    return `${this.origin}/${bucketSeg}/${encodedKey}`;
  }

  /** 本地计算预签名下载 URL，供播放器直接拉流，零网络开销 */
  presignGet(key: string, expiresInSec = DEFAULT_GET_EXPIRES_SEC): string {
    return presignUrl(this.creds, {
      method: 'GET',
      url: this.objectUrl(key),
      expiresInSec,
      now: this.now(),
    });
  }

  /** 本地计算预签名上传 URL 与建议请求头，供原生流式 PUT 使用 */
  presignPut(
    key: string,
    contentType?: string,
    expiresInSec = DEFAULT_PUT_EXPIRES_SEC,
  ): { url: string; headers: Record<string, string> } {
    const url = presignUrl(this.creds, {
      method: 'PUT',
      url: this.objectUrl(key),
      expiresInSec,
      now: this.now(),
    });
    const headers: Record<string, string> = {};
    if (contentType) headers['Content-Type'] = contentType;
    return { url, headers };
  }

  /** 校验凭据与存储桶是否可访问（HEAD /<bucket>） */
  async testConnection(): Promise<void> {
    const signed = signRequest(this.creds, {
      method: 'HEAD',
      url: this.objectUrl(''),
      now: this.now(),
    });
    const resp = await getPlatform().http.request({
      url: signed.url,
      method: 'head',
      headers: signed.headers,
      timeout: REQUEST_TIMEOUT_MS,
    });
    if (resp.statusCode >= 200 && resp.statusCode < 300) return;
    if (resp.statusCode === 403) throw new R2Error('凭据无效或无权访问该存储桶（HTTP 403）', 403);
    if (resp.statusCode === 404) throw new R2Error('存储桶不存在，请检查 Bucket 名称（HTTP 404）', 404);
    throw new R2Error(`连接 R2 失败（HTTP ${resp.statusCode}）`, resp.statusCode);
  }

  async headObject(key: string): Promise<{ exists: boolean; size?: number; etag?: string; contentType?: string }> {
    const signed = signRequest(this.creds, {
      method: 'HEAD',
      url: this.objectUrl(key),
      now: this.now(),
    });
    const resp = await getPlatform().http.request({
      url: signed.url,
      method: 'head',
      headers: signed.headers,
      timeout: REQUEST_TIMEOUT_MS,
    });
    if (resp.statusCode === 404) return { exists: false };
    if (resp.statusCode < 200 || resp.statusCode >= 300) {
      throw new R2Error(`检查对象失败（HTTP ${resp.statusCode}）`, resp.statusCode);
    }
    const len = Number(resp.headers['content-length']);
    return {
      exists: true,
      size: Number.isFinite(len) ? len : undefined,
      etag: resp.headers.etag,
      contentType: resp.headers['content-type'],
    };
  }

  async getJson<T>(key: string, ifNoneMatch?: string | null): Promise<JsonGetResult<T>> {
    const headers: Record<string, string> = {};
    if (ifNoneMatch) headers['If-None-Match'] = ifNoneMatch;
    const signed = signRequest(this.creds, {
      method: 'GET',
      url: this.objectUrl(key),
      headers,
      now: this.now(),
    });
    const resp = await getPlatform().http.request({
      url: signed.url,
      method: 'get',
      headers: signed.headers,
      timeout: REQUEST_TIMEOUT_MS,
    });
    if (resp.statusCode === 304) return { status: 'not-modified' };
    if (resp.statusCode === 404) return { status: 'not-found' };
    if (resp.statusCode < 200 || resp.statusCode >= 300) {
      throw new R2Error(`读取云端索引失败（HTTP ${resp.statusCode}）`, resp.statusCode);
    }
    const text = typeof resp.body === 'string' ? resp.body : '';
    let data: T;
    try {
      data = JSON.parse(text) as T;
    } catch {
      throw new R2Error('云端索引 JSON 格式损坏');
    }
    return { status: 'ok', data, etag: resp.headers.etag ?? null };
  }

  async putJson(key: string, data: unknown, ifMatch?: string | null): Promise<JsonPutResult> {
    const body = JSON.stringify(data);
    const headers: Record<string, string> = { 'Content-Type': 'application/json; charset=utf-8' };
    if (ifMatch) headers['If-Match'] = ifMatch;
    const signed = signRequest(this.creds, {
      method: 'PUT',
      url: this.objectUrl(key),
      headers,
      body,
      now: this.now(),
    });
    const resp = await getPlatform().http.request({
      url: signed.url,
      method: 'put',
      headers: signed.headers,
      body,
      timeout: REQUEST_TIMEOUT_MS,
    });
    if (resp.statusCode === 412) return { status: 'precondition-failed' };
    if (resp.statusCode < 200 || resp.statusCode >= 300) {
      throw new R2Error(`写入云端索引失败（HTTP ${resp.statusCode}）`, resp.statusCode);
    }
    return { status: 'ok', etag: resp.headers.etag ?? null };
  }

  async deleteObject(key: string): Promise<void> {
    const signed = signRequest(this.creds, {
      method: 'DELETE',
      url: this.objectUrl(key),
      now: this.now(),
    });
    const resp = await getPlatform().http.request({
      url: signed.url,
      method: 'delete',
      headers: signed.headers,
      timeout: REQUEST_TIMEOUT_MS,
    });
    if (resp.statusCode === 404) return;
    if (resp.statusCode < 200 || resp.statusCode >= 300) {
      throw new R2Error(`删除云端对象失败（HTTP ${resp.statusCode}）`, resp.statusCode);
    }
  }
}
