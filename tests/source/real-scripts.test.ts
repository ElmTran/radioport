/**
 * 真实音源脚本测试：扫描 .local/sources/*.js，没有脚本就跳过。
 *
 * - 默认：只检查初始化，网络请求一律返回失败（不访问外网）
 * - RADIOPORT_E2E=1：真实联网，对每个支持的平台用一首知名歌曲取一次链接，打印结果
 *
 * 脚本只在 QuickJS 沙箱里执行。.local 不进 git。
 */
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

import { afterAll, beforeAll, describe, expect, it } from '@jest/globals';

import { setPlatform } from '@/core/platform';
import { SourceHost } from '@/core/source/host';
import { newSourceInfo } from '@/core/source/script-info';

import { createNodePlatform } from '../support/node-platform';
import { QuickJSSandbox } from '../support/quickjs-sandbox';
import { SAMPLE_MUSIC } from './sample-music';

const DIR = join(__dirname, '../../.local/sources');
const scripts = existsSync(DIR) ? readdirSync(DIR).filter((f) => f.endsWith('.js')) : [];
const E2E = process.env.RADIOPORT_E2E === '1';

// 没有脚本（比如 CI 上）就整组跳过。不能只靠 describe.skip：里面一个用例都没有时 jest 会报错
const d = scripts.length ? describe : describe.skip;

d('真实音源脚本', () => {
  if (!scripts.length) it('.local/sources 里没有脚本', () => {});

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
  });

  for (const file of scripts) {
    describe(file, () => {
      let host: SourceHost;
      afterAll(() => host?.destroy());

      it('初始化成功', async () => {
        const script = readFileSync(join(DIR, file), 'utf8');
        const info = newSourceInfo(script);
        host = new SourceHost(() => new QuickJSSandbox(), info);
        const logs: string[] = [];
        host.on('log', (l, m) => logs.push(`${l}: ${m}`));
        const status = await host.start(script);
        console.log(`[${file}] ${info.name} v${info.version}\n状态：${JSON.stringify(status, null, 1)}\n日志：\n${logs.join('\n')}`);
        expect(status.state).toBe('ready');
      }, 30_000);

      (E2E ? it : it.skip)(
        '每个平台取一次链接（联网）',
        async () => {
          const status = host.getStatus();
          if (status.state !== 'ready') throw new Error('没有初始化成功');
          const results: string[] = [];
          for (const [source, p] of Object.entries(status.sources)) {
            const music = SAMPLE_MUSIC[source];
            if (!music) {
              results.push(`${source}：没有样例歌曲，跳过`);
              continue;
            }
            const quality = p.qualitys.includes('320k') ? '320k' : (p.qualitys[0] ?? '128k');
            const t = Date.now();
            try {
              const url = await host.getMusicUrl(source, music, quality);
              results.push(`${source} ${quality}：成功（${Date.now() - t}ms）${url.slice(0, 80)}…`);
            } catch (e) {
              results.push(`${source} ${quality}：失败（${Date.now() - t}ms）${(e as Error).message}`);
            }
          }
          console.log(`[${file}] 取链结果：\n${results.join('\n')}`);
          expect(results.some((r) => r.includes('成功'))).toBe(true);
        },
        180_000,
      );
    });
  }
});

if (!scripts.length) {
  it.skip('.local/sources 里没有音源脚本', () => {});
}
