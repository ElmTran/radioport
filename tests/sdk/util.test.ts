/**
 * 曲库 SDK 公共工具：对照 lx 算出的期望值（tests/fixtures/gen-sdk-util.mjs）。
 * retry 和 http 封装是我们自己的逻辑，这里直接测行为。
 */
import { describe, expect, it, jest } from '@jest/globals';

import { setPlatform, type HttpRequest } from '@/core/platform';
import { BadResponseError, encodeForm, requestJson, requestText, retry } from '@/core/sdk/http';
import { dateFormat, decodeName, expectSource, formatPlayCount, formatPlayTime, formatSingerName, playCountText, sizeFormate } from '@/core/sdk/util';
import type { MusicInfoOnline } from '@/core/types/music';

import fixture from '../fixtures/sdk-util.json';
import { createNodePlatform } from '../support/node-platform';

process.env.TZ = 'Asia/Shanghai';

describe('和 lx 的工具函数一致', () => {
  it.each(fixture.decodeName.map((c) => [c.input, c.expected] as const))('decodeName(%j)', (input, expected) => {
    expect(decodeName(input)).toBe(expected);
  });
  it.each(fixture.formatPlayTime.map((c) => [c.input, c.expected] as const))('formatPlayTime(%j)', (input, expected) => {
    expect(formatPlayTime(input)).toBe(expected);
  });
  it.each(fixture.sizeFormate.map((c) => [c.input, c.expected] as const))('sizeFormate(%j)', (input, expected) => {
    expect(sizeFormate(input)).toBe(expected);
  });
  it.each(fixture.formatPlayCount.map((c) => [c.input, c.expected] as const))('formatPlayCount(%j)', (input, expected) => {
    expect(formatPlayCount(input)).toBe(expected);
  });
  it.each(fixture.dateFormat.map((c) => [c.input, c.format, c.expected] as const))('dateFormat(%j, %j)', (input, format, expected) => {
    expect(dateFormat(input, format ?? undefined)).toBe(expected);
  });
  it.each(fixture.formatSingerName.map((c) => [c.input, c.isUndefined, c.key, c.expected] as const))('formatSingerName(%j)', (input, isUndefined, key, expected) => {
    expect(formatSingerName(isUndefined ? undefined : input, key ?? undefined)).toBe(expected);
  });
});

describe('playCountText', () => {
  it('没有值时返回 undefined，数字和字符串都能格式化', () => {
    expect(playCountText(undefined)).toBeUndefined();
    expect(playCountText(null)).toBeUndefined();
    expect(playCountText(123456)).toBe('12.3万');
    expect(playCountText('123456')).toBe('12.3万');
    expect(playCountText('不是数字')).toBe('不是数字');
  });
});

describe('expectSource', () => {
  it('平台不对时抛错', () => {
    const m = { source: 'kw' } as MusicInfoOnline;
    expect(expectSource(m, 'kw')).toBe(m);
    expect(() => expectSource(m, 'kg')).toThrow('kw');
  });
});

describe('http 封装', () => {
  const capture = (body = '{"a":1}') => {
    const calls: HttpRequest[] = [];
    setPlatform(
      createNodePlatform({
        http: {
          request: async (req) => {
            calls.push(req);
            return { statusCode: 200, statusMessage: 'OK', headers: {}, body, url: req.url };
          },
        },
      }),
    );
    return calls;
  };

  it('默认 get，带默认头和 15 秒超时', async () => {
    const calls = capture();
    await requestText('http://x/');
    expect(calls[0]).toMatchObject({ url: 'http://x/', method: 'get', timeout: 15000, binary: false });
    expect(calls[0]!.headers).toMatchObject({ accept: 'application/json' });
    expect(calls[0]!.headers!['user-agent']).toContain('Mozilla');
  });

  it('调用方的头不分大小写地覆盖默认头', async () => {
    const calls = capture();
    await requestText('http://x/', { headers: { 'User-Agent': 'ua', Referer: 'r' } });
    expect(calls[0]!.headers).toMatchObject({ 'user-agent': 'ua', referer: 'r' });
    expect(Object.keys(calls[0]!.headers!).filter((k) => k.toLowerCase() === 'user-agent')).toHaveLength(1);
  });

  it('form 默认 post 并编码', async () => {
    const calls = capture();
    await requestText('http://x/', { form: { 'a b': '中&', n: 1 } });
    expect(calls[0]).toMatchObject({ method: 'post', body: 'a%20b=%E4%B8%AD%26&n=1' });
    expect(calls[0]!.headers!['content-type']).toBe('application/x-www-form-urlencoded');
    expect(encodeForm({ x: 'y' })).toBe('x=y');
  });

  it('json 默认 post 并序列化；调用方指定的 Content-Type 优先', async () => {
    const calls = capture();
    await requestText('http://x/', { json: { a: 1 } });
    expect(calls[0]).toMatchObject({ method: 'post', body: '{"a":1}' });
    expect(calls[0]!.headers!['content-type']).toBe('application/json');
    await requestText('http://x/', { json: { a: 1 }, headers: { 'Content-Type': 'text/plain' } });
    expect(calls[1]!.headers!['content-type']).toBe('text/plain');
  });

  it('requestJson 解析失败时抛 BadResponseError', async () => {
    capture('{"a":1}');
    expect((await requestJson('http://x/')).body).toEqual({ a: 1 });
    capture('<html>');
    await expect(requestJson('http://x/')).rejects.toBeInstanceOf(BadResponseError);
  });
});

describe('retry', () => {
  it('内容不对时重试，默认总共 3 次', async () => {
    const fn = jest.fn(async (): Promise<string> => {
      throw new BadResponseError('x');
    });
    await expect(retry(fn)).rejects.toBeInstanceOf(BadResponseError);
    expect(fn).toHaveBeenCalledTimes(3);
  });

  it('第二次成功就返回', async () => {
    let n = 0;
    await expect(
      retry(async () => {
        if (++n < 2) throw new BadResponseError('x');
        return 'ok';
      }),
    ).resolves.toBe('ok');
    expect(n).toBe(2);
  });

  it('网络错误默认不重试，network 选项打开后才重试', async () => {
    const fn = jest.fn(async (): Promise<string> => {
      throw new Error('net');
    });
    await expect(retry(fn)).rejects.toThrow('net');
    expect(fn).toHaveBeenCalledTimes(1);
    fn.mockClear();
    await expect(retry(fn, { network: true })).rejects.toThrow('net');
    expect(fn).toHaveBeenCalledTimes(3);
  });
});
