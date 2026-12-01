/**
 * R2 配置二维码的编解码：和电脑脚本（scripts/r2-qr.mjs）、App 扫码共用一份格式。
 * 再用 qrcode 真的编出矩阵，确认密钥长度下二维码不会过密。
 */
import { describe, expect, it } from '@jest/globals';
import QRCode from 'qrcode';

import { decodeR2Share, encodeR2Share, R2_SHARE_PREFIX } from '@/core/cloud/share';

const cfg = {
  accountId: '0123456789abcdef0123456789abcdef',
  bucket: 'radioport-audio',
  // R2 的 Access Key 是 32 位 hex，Secret 是 64 位 hex
  accessKeyId: 'a'.repeat(32),
  secretAccessKey: 'b'.repeat(64),
};

describe('R2 配置二维码', () => {
  it('编码再解码得到同样的配置，首尾空白会被去掉', () => {
    const text = encodeR2Share({ ...cfg, bucket: '  radioport-audio ' });
    expect(text.startsWith(R2_SHARE_PREFIX)).toBe(true);
    expect(decodeR2Share(`  ${text}\n`)).toEqual({ ok: true, config: cfg });
  });

  it('自定义端点也带上', () => {
    const withEndpoint = { ...cfg, endpoint: 'https://r2.example.com' };
    expect(decodeR2Share(encodeR2Share(withEndpoint))).toEqual({ ok: true, config: withEndpoint });
  });

  it('扫到别的二维码、坏内容、缺字段、新版本格式时给出能看懂的原因', () => {
    expect(decodeR2Share('https://example.com')).toEqual({ ok: false, error: '这不是 Radioport 的 R2 配置二维码' });
    expect(decodeR2Share(`${R2_SHARE_PREFIX}{oops`)).toEqual({ ok: false, error: '二维码内容损坏，请重新生成' });
    expect(decodeR2Share(`${R2_SHARE_PREFIX}[]`)).toEqual({ ok: false, error: '二维码内容损坏，请重新生成' });

    const noSecret = encodeR2Share({ ...cfg, secretAccessKey: '' });
    expect(decodeR2Share(noSecret)).toEqual({ ok: false, error: '二维码里缺少：Secret Access Key' });

    const future = `${R2_SHARE_PREFIX}${JSON.stringify({ ...cfg, v: 2 })}`;
    expect(decodeR2Share(future)).toMatchObject({ ok: false, error: expect.stringContaining('升级') });

    const badEndpoint = `${R2_SHARE_PREFIX}${JSON.stringify({ ...cfg, v: 1, endpoint: 'javascript:alert(1)' })}`;
    expect(decodeR2Share(badEndpoint)).toEqual({ ok: false, error: '二维码里的端点地址不对' });
  });

  it('真实长度的密钥编出的二维码放得进 80 列的终端（脚本用 small 模式，一个模块占一列，四周各留 4 列）', () => {
    const qr = QRCode.create(encodeR2Share(cfg), { errorCorrectionLevel: 'M' });
    expect(qr.modules.size + 8).toBeLessThanOrEqual(80);
  });
});
