/**
 * 纯 TS SHA-256 / HMAC-SHA256 与 AWS SigV4 签名差分测试：
 * - 哈希和 HMAC 与 Node 原生 node:crypto 逐字节比对（含边界块长与中文 UTF-8）
 * - SigV4 请求头签名和预签名 URL 对齐 AWS 官方参考向量
 */
import nodeCrypto from 'node:crypto';
import { describe, expect, it } from '@jest/globals';

import { hmacSha256Hex, sha256Hex } from '@/core/cloud/sha256';
import { EMPTY_SHA256, encodeRfc3986, presignUrl, signRequest } from '@/core/cloud/sigv4';

describe('sha256 / hmacSha256 与 node:crypto 差分', () => {
  const samples = [
    '',
    'abc',
    'a'.repeat(55), // 刚好一字节不跨块
    'a'.repeat(56), // 刚好跨到第二块
    'a'.repeat(64), // 整块
    'a'.repeat(129), // 多块
    'Radioport 云端转存 🎵🎶 — 晴天',
    '{"version":1,"objects":{"wy_123":{"quality":"320k"}}}',
  ];

  it.each(samples)('sha256Hex(%p) 与 node:crypto 一致', (s) => {
    const expected = nodeCrypto.createHash('sha256').update(s, 'utf8').digest('hex');
    expect(sha256Hex(s)).toBe(expected);
  });

  it('空串哈希等于 EMPTY_SHA256', () => {
    expect(sha256Hex('')).toBe(EMPTY_SHA256);
  });

  it('hmacSha256Hex 短密钥、长密钥（>64 字节）和中文都与 node:crypto 一致', () => {
    const keys = ['secret', 'AWS4wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY', 'k'.repeat(100), '中文密钥🔑'];
    for (const key of keys) {
      for (const msg of samples) {
        const expected = nodeCrypto.createHmac('sha256', Buffer.from(key, 'utf8')).update(msg, 'utf8').digest('hex');
        expect(hmacSha256Hex(key, msg)).toBe(expected);
      }
    }
  });
});

describe('AWS SigV4 规范向量校验', () => {
  const awsCreds = {
    accessKeyId: 'AKIAIOSFODNN7EXAMPLE',
    secretAccessKey: 'wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY',
    region: 'us-east-1',
    service: 's3',
  };

  it('encodeRfc3986 正确编码保留字符与中文', () => {
    expect(encodeRfc3986("a b!c'd(e)*~_-.中文")).toBe('a%20b%21c%27d%28e%29%2A~_-.%E4%B8%AD%E6%96%87');
    expect(encodeRfc3986('audio/v1/kw_1', false)).toBe('audio/v1/kw_1');
  });

  it('AWS 官方 S3 GET Object 请求头签名向量完全一致', () => {
    // 参考：AWS S3 SigV4 文档 Example: GET Object
    const signed = signRequest(awsCreds, {
      method: 'GET',
      url: 'https://examplebucket.s3.amazonaws.com/test.txt',
      headers: { Range: 'bytes=0-9' },
      now: new Date('2013-05-24T00:00:00Z'),
    });
    expect(signed.headers['x-amz-date']).toBe('20130524T000000Z');
    expect(signed.headers['x-amz-content-sha256']).toBe(EMPTY_SHA256);
    expect(signed.headers.Authorization).toBe(
      'AWS4-HMAC-SHA256 Credential=AKIAIOSFODNN7EXAMPLE/20130524/us-east-1/s3/aws4_request, SignedHeaders=host;range;x-amz-content-sha256;x-amz-date, Signature=f0e8bdb87c964420e857bd35b5d6ed310bd44f0170aba48dd91039c6036bdb41',
    );
  });

  it('AWS 官方 S3 预签名 GET URL 向量完全一致', () => {
    // 参考：AWS S3 SigV4 文档 Example: GET Object (Query String)
    const url = presignUrl(awsCreds, {
      method: 'GET',
      url: 'https://examplebucket.s3.amazonaws.com/test.txt',
      expiresInSec: 86400,
      now: new Date('2013-05-24T00:00:00Z'),
    });
    expect(url).toBe(
      'https://examplebucket.s3.amazonaws.com/test.txt?X-Amz-Algorithm=AWS4-HMAC-SHA256&X-Amz-Credential=AKIAIOSFODNN7EXAMPLE%2F20130524%2Fus-east-1%2Fs3%2Faws4_request&X-Amz-Date=20130524T000000Z&X-Amz-Expires=86400&X-Amz-SignedHeaders=host&X-Amz-Signature=aeeed9bbccd4d02ee5c0109b86d86835f995330da4c265957d157751f604d404',
    );
  });

  it('R2 默认 region=auto 且按 Path-Style 正确签名', () => {
    const signed = signRequest(
      { accessKeyId: 'r2key', secretAccessKey: 'r2secret' },
      {
        method: 'PUT',
        url: 'https://acc123.r2.cloudflarestorage.com/radioport-audio/meta/v1/catalog.json',
        body: '{"version":1}',
        headers: { 'Content-Type': 'application/json' },
        now: new Date('2026-12-01T12:00:00Z'),
      },
    );
    expect(signed.headers.Authorization).toContain('Credential=r2key/20261201/auto/s3/aws4_request');
    expect(signed.headers['x-amz-content-sha256']).toBe(sha256Hex('{"version":1}'));
  });
});
