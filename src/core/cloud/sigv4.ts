/**
 * AWS Signature Version 4（S3 / Cloudflare R2）。
 *
 * 支持两种模式：
 * - signRequest：Authorization 请求头签名（用于 JSON 索引读写、HEAD、DELETE）
 * - presignUrl：URL 查询参数预签名（用于播放器 GET 拉流、原生流式 PUT 上传）
 */
import { hmacSha256, hmacSha256Hex, sha256Hex, utf8Bytes } from './sha256';

export const EMPTY_SHA256 = 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855';
export const UNSIGNED_PAYLOAD = 'UNSIGNED-PAYLOAD';

export type SigV4Credentials = {
  accessKeyId: string;
  secretAccessKey: string;
  /** R2 固定为 'auto' */
  region?: string;
  /** S3 固定为 's3' */
  service?: string;
};

export type SignRequestInput = {
  method: 'GET' | 'PUT' | 'HEAD' | 'DELETE';
  /** 完整目标地址（不含查询串或含查询串均可） */
  url: string;
  headers?: Record<string, string>;
  /** 默认按空请求体哈希；传入字符串或字节时计算 SHA-256；可显式传 UNSIGNED_PAYLOAD */
  body?: string | Uint8Array;
  payloadHash?: string;
  now?: Date;
};

export type SignedRequest = {
  url: string;
  headers: Record<string, string>;
};

export type PresignInput = {
  method: 'GET' | 'PUT' | 'HEAD' | 'DELETE';
  url: string;
  /** 秒，R2 上限 7 天（604800） */
  expiresInSec: number;
  now?: Date;
};

/** RFC 3986 严格编码（AWS SigV4 要求连 ! ' ( ) * 也编码，斜杠按需保留） */
export function encodeRfc3986(value: string, encodeSlash = true): string {
  const bytes = utf8Bytes(value);
  let out = '';
  for (let i = 0; i < bytes.length; i++) {
    const b = bytes[i]!;
    const isUnreserved =
      (b >= 0x41 && b <= 0x5a) || // A-Z
      (b >= 0x61 && b <= 0x7a) || // a-z
      (b >= 0x30 && b <= 0x39) || // 0-9
      b === 0x2d || // -
      b === 0x5f || // _
      b === 0x2e || // .
      b === 0x7e; // ~
    if (isUnreserved || (!encodeSlash && b === 0x2f)) {
      out += String.fromCharCode(b);
    } else {
      out += `%${b.toString(16).toUpperCase().padStart(2, '0')}`;
    }
  }
  return out;
}

function formatAmzDates(date: Date): { amzDate: string; dateStamp: string } {
  const pad = (n: number) => String(n).padStart(2, '0');
  const y = date.getUTCFullYear();
  const m = pad(date.getUTCMonth() + 1);
  const d = pad(date.getUTCDate());
  const hh = pad(date.getUTCHours());
  const mm = pad(date.getUTCMinutes());
  const ss = pad(date.getUTCSeconds());
  const dateStamp = `${y}${m}${d}`;
  return { amzDate: `${dateStamp}T${hh}${mm}${ss}Z`, dateStamp };
}

function parseUrlParts(rawUrl: string): { origin: string; host: string; pathname: string; query: [string, string][] } {
  const m = /^(https?):\/\/([^/?#]+)(\/[^?#]*)?(\?[^#]*)?$/.exec(rawUrl);
  if (!m) throw new Error(`无效的 URL：${rawUrl}`);
  const scheme = m[1]!;
  const host = m[2]!;
  const pathname = m[3] || '/';
  const search = m[4] ? m[4].slice(1) : '';
  const query: [string, string][] = [];
  if (search) {
    for (const part of search.split('&')) {
      if (!part) continue;
      const eq = part.indexOf('=');
      if (eq < 0) query.push([decodeURIComponent(part), '']);
      else query.push([decodeURIComponent(part.slice(0, eq)), decodeURIComponent(part.slice(eq + 1))]);
    }
  }
  return { origin: `${scheme}://${host}`, host, pathname, query };
}

function canonicalUri(pathname: string): string {
  // 先解码已有的百分号编码再按 RFC 3986 统一编码，避免双重编码
  const segments = pathname.split('/').map((seg) => encodeRfc3986(decodeURIComponent(seg), true));
  return segments.join('/') || '/';
}

function canonicalQuery(pairs: [string, string][]): string {
  return pairs
    .map(([k, v]) => [encodeRfc3986(k, true), encodeRfc3986(v, true)] as const)
    .sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : a[1] < b[1] ? -1 : a[1] > b[1] ? 1 : 0))
    .map(([k, v]) => `${k}=${v}`)
    .join('&');
}

function normalizeHeaderValue(v: string): string {
  return v.trim().replace(/\s+/g, ' ');
}

function deriveSigningKey(secret: string, dateStamp: string, region: string, service: string): Uint8Array {
  const kDate = hmacSha256(`AWS4${secret}`, dateStamp);
  const kRegion = hmacSha256(kDate, region);
  const kService = hmacSha256(kRegion, service);
  return hmacSha256(kService, 'aws4_request');
}

/** 计算 Authorization 头签名 */
export function signRequest(creds: SigV4Credentials, input: SignRequestInput): SignedRequest {
  const region = creds.region ?? 'auto';
  const service = creds.service ?? 's3';
  const { amzDate, dateStamp } = formatAmzDates(input.now ?? new Date());
  const parsed = parseUrlParts(input.url);
  const payloadHash =
    input.payloadHash ?? (input.body === undefined ? EMPTY_SHA256 : sha256Hex(input.body));

  const lowered = new Map<string, string>();
  if (input.headers) {
    for (const [k, v] of Object.entries(input.headers)) {
      lowered.set(k.toLowerCase(), normalizeHeaderValue(v));
    }
  }
  lowered.set('host', parsed.host);
  lowered.set('x-amz-date', amzDate);
  lowered.set('x-amz-content-sha256', payloadHash);

  const sortedNames = [...lowered.keys()].sort();
  const canonicalHeaders = sortedNames.map((k) => `${k}:${lowered.get(k)!}\n`).join('');
  const signedHeaders = sortedNames.join(';');

  const cUri = canonicalUri(parsed.pathname);
  const cQuery = canonicalQuery(parsed.query);
  const canonicalRequest = [input.method, cUri, cQuery, canonicalHeaders, signedHeaders, payloadHash].join('\n');

  const scope = `${dateStamp}/${region}/${service}/aws4_request`;
  const stringToSign = ['AWS4-HMAC-SHA256', amzDate, scope, sha256Hex(canonicalRequest)].join('\n');
  const signingKey = deriveSigningKey(creds.secretAccessKey, dateStamp, region, service);
  const signature = hmacSha256Hex(signingKey, stringToSign);

  const outHeaders: Record<string, string> = {};
  if (input.headers) {
    for (const [k, v] of Object.entries(input.headers)) {
      if (k.toLowerCase() !== 'host') outHeaders[k] = v;
    }
  }
  outHeaders['x-amz-date'] = amzDate;
  outHeaders['x-amz-content-sha256'] = payloadHash;
  outHeaders.Authorization = `AWS4-HMAC-SHA256 Credential=${creds.accessKeyId}/${scope}, SignedHeaders=${signedHeaders}, Signature=${signature}`;

  const finalUrl = cQuery ? `${parsed.origin}${cUri}?${cQuery}` : `${parsed.origin}${cUri}`;
  return { url: finalUrl, headers: outHeaders };
}

/** 计算查询参数预签名 URL（只签 host，允许上传时自由携带 Content-Type 等头） */
export function presignUrl(creds: SigV4Credentials, input: PresignInput): string {
  const region = creds.region ?? 'auto';
  const service = creds.service ?? 's3';
  const { amzDate, dateStamp } = formatAmzDates(input.now ?? new Date());
  const parsed = parseUrlParts(input.url);
  const expires = Math.max(1, Math.min(604_800, Math.floor(input.expiresInSec)));
  const scope = `${dateStamp}/${region}/${service}/aws4_request`;

  const queryPairs: [string, string][] = [
    ...parsed.query,
    ['X-Amz-Algorithm', 'AWS4-HMAC-SHA256'],
    ['X-Amz-Credential', `${creds.accessKeyId}/${scope}`],
    ['X-Amz-Date', amzDate],
    ['X-Amz-Expires', String(expires)],
    ['X-Amz-SignedHeaders', 'host'],
  ];

  const cUri = canonicalUri(parsed.pathname);
  const cQuery = canonicalQuery(queryPairs);
  const canonicalHeaders = `host:${parsed.host}\n`;
  const canonicalRequest = [input.method, cUri, cQuery, canonicalHeaders, 'host', UNSIGNED_PAYLOAD].join('\n');

  const stringToSign = ['AWS4-HMAC-SHA256', amzDate, scope, sha256Hex(canonicalRequest)].join('\n');
  const signingKey = deriveSigningKey(creds.secretAccessKey, dateStamp, region, service);
  const signature = hmacSha256Hex(signingKey, stringToSign);

  return `${parsed.origin}${cUri}?${cQuery}&X-Amz-Signature=${signature}`;
}
