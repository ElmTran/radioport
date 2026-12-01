/**
 * 真实 Cloudflare R2 端到端测试（默认跳过）。
 *
 * 运行方式：
 * 1. 把 { accountId, bucket, accessKeyId, secretAccessKey } 放到 .local/r2.json
 * 2. 执行 RADIOPORT_E2E=1 npx jest tests/e2e/r2.test.ts
 *
 * 测试只读写 __e2e__/ 下的临时对象，结束后自动清理，不触碰真实曲库索引。
 */
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from '@jest/globals';

import { isValidR2Config, R2Client, type R2Config } from '@/core/cloud';
import { setPlatform } from '@/core/platform';

import { createNodePlatform } from '../support/node-platform';

const CONFIG_FILE = path.resolve(process.cwd(), '.local/r2.json');

function loadConfig(): R2Config | null {
  if (process.env.RADIOPORT_E2E !== '1' || !fs.existsSync(CONFIG_FILE)) return null;
  try {
    const parsed = JSON.parse(fs.readFileSync(CONFIG_FILE, 'utf8')) as Partial<R2Config>;
    return isValidR2Config(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

const config = loadConfig();
const maybe = config ? describe : describe.skip;

maybe('真实 Cloudflare R2 E2E', () => {
  it('校验连接、预签名 PUT/GET、条件写入（If-Match / If-None-Match）并清理临时对象', async () => {
    setPlatform(createNodePlatform());
    const client = new R2Client(config!);
    await client.testConnection();

    const suffix = `${Date.now()}_${Math.random().toString(16).slice(2, 8)}`;
    const audioKey = `__e2e__/audio_${suffix}`;
    const jsonKey = `__e2e__/meta_${suffix}.json`;
    const sample = Buffer.from('radioport-r2-e2e-audio-payload');

    try {
      // 1. 预签名 PUT + 预签名 GET
      const put = client.presignPut(audioKey, 'audio/mpeg');
      const putResp = await fetch(put.url, { method: 'PUT', headers: put.headers, body: sample });
      expect(putResp.ok).toBe(true);

      const getUrl = client.presignGet(audioKey);
      const getResp = await fetch(getUrl);
      expect(getResp.status).toBe(200);
      expect(Buffer.from(await getResp.arrayBuffer()).equals(sample)).toBe(true);

      // 2. JSON 写入 + ETag 304 + 412 冲突检测
      const p1 = await client.putJson(jsonKey, { step: 1 });
      expect(p1.status).toBe('ok');
      const g1 = await client.getJson<{ step: number }>(jsonKey);
      expect(g1).toMatchObject({ status: 'ok', data: { step: 1 } });
      const etag = g1.status === 'ok' ? g1.etag : null;
      expect(etag).toBeTruthy();

      const g304 = await client.getJson(jsonKey, etag);
      expect(g304.status).toBe('not-modified');

      const badPut = await client.putJson(jsonKey, { step: 2 }, '"wrong-etag"');
      expect(badPut.status).toBe('precondition-failed');
    } finally {
      await client.deleteObject(audioKey).catch(() => {});
      await client.deleteObject(jsonKey).catch(() => {});
    }
  }, 30_000);
});
