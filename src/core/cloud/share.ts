/**
 * R2 配置的二维码内容：扫码导入，省得在手机上手输密钥。
 *
 * 格式：`RADIOPORT-R2:` + JSON `{ v, accountId, bucket, accessKeyId, secretAccessKey, endpoint? }`。
 * 前缀让扫到别的二维码时能直接认出来不是；v 是格式版本，以后改格式时旧版 App 会提示升级而不是填错。
 *
 * 这个文件只用 `import type`，没有运行时依赖：电脑上的 scripts/r2-qr.mjs 直接用 Node 跑它，
 * 生成第一台手机要扫的二维码，和 App 里的解码共用同一份代码。
 */
import type { R2Config } from './r2-client';

export const R2_SHARE_PREFIX = 'RADIOPORT-R2:';
export const R2_SHARE_VERSION = 1;

export type R2ShareResult = { ok: true; config: R2Config } | { ok: false; error: string };

const str = (v: unknown): string => (typeof v === 'string' ? v.trim() : '');

export function encodeR2Share(cfg: R2Config): string {
  const body: Record<string, string | number> = {
    v: R2_SHARE_VERSION,
    accountId: cfg.accountId.trim(),
    bucket: cfg.bucket.trim(),
    accessKeyId: cfg.accessKeyId.trim(),
    secretAccessKey: cfg.secretAccessKey.trim(),
  };
  const endpoint = cfg.endpoint?.trim();
  if (endpoint) body.endpoint = endpoint;
  return R2_SHARE_PREFIX + JSON.stringify(body);
}

/** 解码扫到的文字。不是 Radioport 的二维码、版本太新、字段不全时返回原因（界面直接显示） */
export function decodeR2Share(text: string): R2ShareResult {
  const raw = text.trim();
  if (!raw.startsWith(R2_SHARE_PREFIX)) return { ok: false, error: '这不是 Radioport 的 R2 配置二维码' };

  let parsed: unknown;
  try {
    parsed = JSON.parse(raw.slice(R2_SHARE_PREFIX.length));
  } catch {
    return { ok: false, error: '二维码内容损坏，请重新生成' };
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return { ok: false, error: '二维码内容损坏，请重新生成' };

  const v = parsed as Record<string, unknown>;
  if (v.v !== R2_SHARE_VERSION) {
    return typeof v.v === 'number' && v.v > R2_SHARE_VERSION
      ? { ok: false, error: '二维码来自更新版本的 Radioport，请先升级这台手机上的 App' }
      : { ok: false, error: '不认识的二维码格式版本' };
  }

  const config: R2Config = {
    accountId: str(v.accountId),
    bucket: str(v.bucket),
    accessKeyId: str(v.accessKeyId),
    secretAccessKey: str(v.secretAccessKey),
  };
  const endpoint = str(v.endpoint);
  if (endpoint) {
    if (!/^https?:\/\/\S+$/i.test(endpoint)) return { ok: false, error: '二维码里的端点地址不对' };
    config.endpoint = endpoint;
  }

  const missing = [
    !config.accountId && !config.endpoint ? 'Account ID' : null,
    !config.bucket ? 'Bucket' : null,
    !config.accessKeyId ? 'Access Key ID' : null,
    !config.secretAccessKey ? 'Secret Access Key' : null,
  ].filter((x): x is string => !!x);
  if (missing.length) return { ok: false, error: `二维码里缺少：${missing.join('、')}` };

  return { ok: true, config };
}
