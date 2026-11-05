/**
 * 取链全流程冒烟（PRD §5）：曲库 SDK 搜歌 → 真实音源脚本取链 → 失败时换源。
 * 需要 RADIOPORT_E2E=1，并且 .local/sources/ 里有音源脚本（用第一个）。
 *
 *   RADIOPORT_E2E=1 npx jest tests/e2e/online.test.ts
 */
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

import { afterAll, beforeAll, describe, expect, it } from '@jest/globals';

import { hostUrlSource, OnlineMusic, type UrlSource } from '@/core/music/online';
import { setPlatform } from '@/core/platform';
import { getProvider } from '@/core/sdk/registry';
import { SourceHost } from '@/core/source/host';
import { newSourceInfo } from '@/core/source/script-info';
import type { OnlineSource } from '@/core/types/music';

import { createNodePlatform } from '../support/node-platform';
import { QuickJSSandbox } from '../support/quickjs-sandbox';

const DIR = join(__dirname, '../../.local/sources');
const script = existsSync(DIR) ? readdirSync(DIR).find((f) => f.endsWith('.js')) : undefined;
const d = process.env.RADIOPORT_E2E === '1' && script ? describe : describe.skip;
const TIMEOUT = 90_000;

const cache = () => {
  const map = new Map<string, string>();
  return { cacheGet: (k: string, key: string) => map.get(`${k}:${key}`), cacheSet: (k: string, key: string, v: string) => void map.set(`${k}:${key}`, v) };
};

/** 已经实现了 SDK 的平台。占位的平台搜索会直接失败 */
async function workingSources(): Promise<OnlineSource[]> {
  const out: OnlineSource[] = [];
  for (const s of ['kw', 'kg', 'tx', 'wy', 'mg'] as const) {
    try {
      await getProvider(s).search('晴天 周杰伦', 1, 1);
      out.push(s);
    } catch (e) {
      console.log(`${s} 不可用：${(e as Error).message}`);
    }
  }
  return out;
}

d('取链全流程（联网）', () => {
  let host: SourceHost;
  let sources: OnlineSource[] = [];

  beforeAll(async () => {
    setPlatform(createNodePlatform());
    const text = readFileSync(join(DIR, script!), 'utf8');
    host = new SourceHost(() => new QuickJSSandbox(), newSourceInfo(text));
    const status = await host.start(text);
    if (status.state !== 'ready') throw new Error(`音源初始化失败：${JSON.stringify(status)}`);
    sources = await workingSources();
    console.log('可用的曲库平台：', sources.join(' '));
  }, TIMEOUT);
  afterAll(() => host?.destroy());

  const online = () => new OnlineMusic({ source: () => hostUrlSource(host), cache: cache(), settings: () => ({ quality: '320k', allowFallback: true }) });

  it(
    '每个平台：搜歌、取链、歌词',
    async () => {
      const o = online();
      const lines: string[] = [];
      for (const s of sources) {
        const page = await getProvider(s).search('晴天 周杰伦', 1, 5);
        const music = page.list[0]!;
        const url = await o.getMusicUrl(music).then(
          (r) => `${r.music.source} ${r.quality} ${r.url.slice(0, 60)}…`,
          (e: Error) => `失败：${e.message}`,
        );
        const lyric = await o.getLyric(music).then(
          (r) => `${r.music.source} ${r.lyric.lyric.split('\n').length} 行${r.lyric.lxlyric ? '，有逐字' : ''}`,
          (e: Error) => `失败：${e.message}`,
        );
        lines.push(`${s} ${music.name} - ${music.singer}\n  链接：${url}\n  歌词：${lyric}`);
      }
      console.log(lines.join('\n'));
      expect(lines.filter((l) => l.includes('链接：失败'))).toEqual([]);
    },
    TIMEOUT,
  );

  it(
    '取链失败时换到其他平台',
    async () => {
      if (sources.length < 2) {
        console.log('能用的平台不到两个，跳过换源测试');
        return;
      }
      const page = await getProvider(sources[0]!).search('晴天 周杰伦', 1, 5);
      const music = page.list[0]!;
      // 聚合类音源会按歌名歌手取链，改坏 id 也能取到；所以直接让原平台的取链失败
      const real = hostUrlSource(host);
      const failing: UrlSource = {
        qualities: (s) => real.qualities(s),
        getMusicUrl: (s, m, q) => (s === music.source ? Promise.reject(new Error('模拟原平台取链失败')) : real.getMusicUrl(s, m, q)),
      };
      const switched: string[] = [];
      const o = new OnlineMusic({ source: () => failing, cache: cache(), settings: () => ({ quality: '320k', allowFallback: true }) });
      const r = await o.getMusicUrl(music, { onFallback: (c) => c && switched.push(c.source) });
      console.log('换源顺序：', switched.join(' → '), '成功：', r.music.source, r.music.name, r.music.singer, r.url.slice(0, 60));
      expect(r.music.source).not.toBe(music.source);
    },
    TIMEOUT,
  );
});
