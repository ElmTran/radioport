/**
 * 用音源管理导入 .local/sources/*.js 里的真实脚本，确认能到"可用"（PRD F1 验收的 Node 部分）。
 * 没有脚本就跳过。默认不联网（脚本发的请求一律失败），和 real-scripts.test.ts 一样。
 *
 * 脚本只在 QuickJS 沙箱里执行。.local 不进 git。
 */
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

import { afterAll, beforeAll, describe, expect, it } from '@jest/globals';

import { setPlatform, type KeyValueStore } from '@/core/platform';
import { SourceManager } from '@/core/source/manager';

import { createNodePlatform } from '../support/node-platform';
import { QuickJSSandbox } from '../support/quickjs-sandbox';

const DIR = join(__dirname, '../../.local/sources');
const scripts = existsSync(DIR) ? readdirSync(DIR).filter((f) => f.endsWith('.js')) : [];
const E2E = process.env.RADIOPORT_E2E === '1';

const d = scripts.length ? describe : describe.skip;

d('音源管理：真实脚本', () => {
  const map = new Map<string, string>();
  const storage: KeyValueStore = { get: (k) => map.get(k), set: (k, v) => void map.set(k, v), delete: (k) => void map.delete(k) };
  let manager: SourceManager;

  beforeAll(() => {
    setPlatform(
      createNodePlatform(
        E2E
          ? {}
          : {
              http: {
                request: async () => {
                  throw new Error('测试环境不联网');
                },
              },
            },
      ),
    );
    manager = new SourceManager(() => new QuickJSSandbox(), { storage });
  });
  afterAll(() => manager?.destroy());

  for (const file of scripts) {
    it(`${file}：导入、切换过去以后可用`, async () => {
      const entry = manager.importScript(readFileSync(join(DIR, file), 'utf8'));
      const status = await manager.setActive(entry.id);
      console.log(`[${file}] ${entry.info.name} v${entry.info.version}（${entry.id}）\n状态：${JSON.stringify(status)}`);
      expect(status?.state).toBe('ready');
      const ready = status as { state: 'ready'; sources: Record<string, { qualitys: string[] }> };
      const url = manager.urlSource();
      expect(url).not.toBeNull();
      for (const [source, p] of Object.entries(ready.sources)) expect(url!.qualities(source as 'kw')).toEqual(p.qualitys);
    }, 30_000);
  }

  it('重启后列表还在', () => {
    const again = new SourceManager(() => new QuickJSSandbox(), { storage });
    expect(again.snapshot().list.map((e) => e.info.name)).toEqual(manager.snapshot().list.map((e) => e.info.name));
    again.destroy();
  });
});

if (!scripts.length) {
  it.skip('.local/sources 里没有音源脚本', () => {});
}
