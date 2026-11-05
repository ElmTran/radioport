/**
 * 曲库 SDK 的差分测试：回放 lx 录下来的请求和响应（tests/fixtures/sdk/gen.mjs）。
 *
 * 每个场景要求：
 * 1. 我们发出的请求和 lx 完全一样：方法、URL、请求体、请求头。签名和加密都包含在内；
 * 2. 用同样的响应算出和 lx 一样的结果（字段映射见 tests/fixtures/sdk/normalize.mjs）；
 * 3. lx 发过的请求我们都发了。
 *
 * 时钟和 Math.random 固定成录制时的值。
 */
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

import { afterAll, afterEach, beforeAll, describe, expect, it, jest } from '@jest/globals';

import { setPlatform, type HttpRequest, type HttpResponse } from '@/core/platform';
import { getProvider } from '@/core/sdk/registry';
import type { MusicProvider } from '@/core/sdk/types';
import type { OnlineSource } from '@/core/types/music';

import { createNodePlatform } from '../support/node-platform';

process.env.TZ = 'Asia/Shanghai';

type Recorded = {
  method: string;
  url: string;
  headers: Record<string, string>;
  body: string | null;
  binary: boolean;
  response: Omit<HttpResponse, 'body'> & { encoding: 'utf8' | 'base64'; body: string };
};
type Scenario = { name: string; op: string; args: unknown[]; requests: Recorded[]; expected?: unknown; rejects?: boolean };
type Fixture = { source: OnlineSource; now: number; random: number; scenarios: Scenario[] };

const DIR = join(__dirname, '../fixtures/sdk');
const fixtures: Fixture[] = readdirSync(DIR)
  .filter((f) => f.endsWith('.json'))
  .map((f) => JSON.parse(readFileSync(join(DIR, f), 'utf8')) as Fixture);

const key = (method: string, url: string, body: unknown) => `${method} ${url} ${body ?? ''}`;

function replayHttp(requests: Recorded[]) {
  const pending = new Map<string, Recorded[]>();
  for (const r of requests) {
    const k = key(r.method, r.url, r.body);
    pending.set(k, [...(pending.get(k) ?? []), r]);
  }
  return {
    pending,
    http: {
      async request(req: HttpRequest): Promise<HttpResponse> {
        const k = key(req.method ?? 'get', req.url, req.body);
        const queue = pending.get(k);
        if (!queue?.length) {
          const left = [...pending.entries()].filter(([, q]) => q.length).map(([x]) => x);
          throw new Error(`请求和 lx 不一致\n我们发的：${k}\nlx 还没被匹配的：\n${left.join('\n')}`);
        }
        const rec = queue.shift() as Recorded;
        expect(req.headers).toEqual(rec.headers);
        const { encoding, body, ...rest } = rec.response;
        return { ...rest, body: encoding === 'base64' ? new Uint8Array(Buffer.from(body, 'base64')) : body };
      },
    },
  };
}

async function callOp(p: MusicProvider, op: string, args: unknown[]): Promise<unknown> {
  const fn = op.split('.').reduce<any>((o, part) => o[part], p);
  if (op === 'songlist.sorts') return fn;
  return fn(...args);
}

const d = fixtures.length ? describe : describe.skip;

d('曲库 SDK 和 lx 的差分', () => {
  afterEach(() => {
    jest.useRealTimers();
    jest.restoreAllMocks();
  });
  beforeAll(() => {
    // 单个文件可能跑很多场景，日志只留错误
    jest.spyOn(console, 'log').mockImplementation(() => {});
  });
  afterAll(() => {
    jest.restoreAllMocks();
  });

  describe.each(fixtures.map((f) => [f.source, f] as const))('%s', (_source, fixture) => {
    it.each(fixture.scenarios.map((s) => [s.name, s] as const))('%s', async (_name, sc) => {
      const { http, pending } = replayHttp(sc.requests);
      setPlatform(createNodePlatform({ http }));
      jest.useFakeTimers({
        now: fixture.now,
        doNotFake: [
          'hrtime',
          'nextTick',
          'performance',
          'queueMicrotask',
          'requestAnimationFrame',
          'cancelAnimationFrame',
          'requestIdleCallback',
          'cancelIdleCallback',
          'setImmediate',
          'clearImmediate',
          'setInterval',
          'clearInterval',
          'setTimeout',
          'clearTimeout',
        ],
      });
      jest.spyOn(Math, 'random').mockReturnValue(fixture.random);

      const run = callOp(getProvider(fixture.source), sc.op, sc.args);
      if (sc.rejects) {
        await expect(run).rejects.not.toThrow('请求和 lx 不一致');
      } else {
        const out = await run;
        expect(JSON.parse(JSON.stringify(out ?? null))).toEqual(sc.expected ?? null);
      }
      const left = [...pending.entries()].filter(([, q]) => q.length).map(([k]) => k);
      expect(left).toEqual([]);
    });
  });
});
