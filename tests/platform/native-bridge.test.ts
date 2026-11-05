/**
 * src/platform 对 lx-native 的包装：沙箱事件按 id 分发、销毁后静默，以及后台定时器。
 * 原生模块换成 tests/support/fake-lx-native.ts（底下是同一份 preload + quickjs-emscripten），
 * 所以这里跑的是和真机一样的 SourceHost → createNativeSandbox → 原生模块 的链路，只是原生那层是假的。
 */
import { afterEach, beforeEach, describe, expect, it, jest } from '@jest/globals';

import { setPlatform } from '@/core/platform';
import { SourceHost } from '@/core/source/host';
import { matchInfo } from '@/core/source/script-info';

import { FakeLxNative } from '../support/fake-lx-native';
import { createNodePlatform } from '../support/node-platform';

jest.mock('../../modules/lx-native', () => {
  const { FakeLxNative: Fake } = jest.requireActual<typeof import('../support/fake-lx-native')>('../support/fake-lx-native');
  return { __esModule: true, default: new Fake() };
});
jest.mock('expo-constants', () => ({ __esModule: true, default: { expoConfig: { version: '0.1.0' } } }));
jest.mock('react-native-mmkv', () => ({ createMMKV: () => new Map() }));

// 必须在 jest.mock 之后取
const native = jest.requireMock<{ default: FakeLxNative }>('../../modules/lx-native').default;
const { createNativeSandbox } = jest.requireActual<typeof import('@/platform/sandbox')>('@/platform/sandbox');
const { createRnPlatform } = jest.requireActual<typeof import('@/platform')>('@/platform');

const HEADER = '/*!\n * @name 测试音源\n * @version 1.0.0\n */\n';

/** 一个只认 kw 的音源，返回的链接里带上 tag，用来区分是哪个沙箱答的 */
const script = (tag: string) => `${HEADER}
lx.on(lx.EVENT_NAMES.request, ({ info }) => Promise.resolve('https://cdn.example.com/${tag}/' + info.musicInfo.songmid + '/' + info.type));
lx.send(lx.EVENT_NAMES.inited, { sources: { kw: { type: 'music', actions: ['musicUrl'], qualitys: ['128k', '320k'] } } });
`;

const MUSIC = { name: '晴天', singer: '周杰伦', source: 'kw', songmid: '123', interval: '04:29', albumName: '', img: '', typeUrl: {}, types: [], _types: {} };

const hosts: SourceHost[] = [];
const startHost = async (s: string) => {
  const host = new SourceHost(createNativeSandbox, { ...matchInfo(s), id: 'user_api_test' });
  hosts.push(host);
  return { host, status: await host.start(s) };
};

beforeEach(() => setPlatform(createNodePlatform()));
afterEach(() => hosts.splice(0).forEach((h) => h.destroy()));

describe('createNativeSandbox', () => {
  it('两个沙箱同时运行，事件按 id 分发', async () => {
    const a = await startHost(script('a'));
    const b = await startHost(script('b'));
    expect(a.status.state).toBe('ready');
    expect(b.status.state).toBe('ready');
    expect(native.sandboxes.size).toBe(2);
    const [ua, ub] = await Promise.all([a.host.getMusicUrl('kw', MUSIC, '320k'), b.host.getMusicUrl('kw', MUSIC, '128k')]);
    expect(ua).toBe('https://cdn.example.com/a/123/320k');
    expect(ub).toBe('https://cdn.example.com/b/123/128k');
  });

  it('脚本抛错时 start 返回错误信息', async () => {
    const { status } = await startHost(`${HEADER}throw new Error('坏了')`);
    expect(status).toEqual({ state: 'failed', error: '坏了' });
  });

  it('console 的输出转成日志', async () => {
    const s = `${HEADER}console.warn('注意', 1, { a: 1 }); lx.send('inited', { sources: {} })`;
    const host = new SourceHost(createNativeSandbox, { ...matchInfo(s), id: 'user_api_test' });
    hosts.push(host);
    const logs: string[] = [];
    host.on('log', (level, message) => logs.push(`${level}: ${message}`));
    await host.start(s);
    await new Promise((r) => setImmediate(r));
    expect(logs).toContain('warn: 注意 1 {"a":1}');
  });

  it('销毁后原生沙箱被释放，之后的 send 不再发给原生', async () => {
    const sandbox = createNativeSandbox();
    const calls: string[] = [];
    const err = await sandbox.start(
      { key: 'k', id: 'x', name: 'n', description: '', version: '', author: '', homepage: '', script: script('c') },
      { onCall: (action) => calls.push(action), onLog: () => {} },
    );
    expect(err).toBe('');
    const before = native.sandboxes.size;
    sandbox.destroy();
    expect(native.sandboxes.size).toBe(before - 1);
    const sent = native.sent.length;
    sandbox.send('request', '{}');
    expect(native.sent.length).toBe(sent);
    sandbox.destroy();
    expect(await sandbox.start({ key: 'k', id: 'x', name: 'n', description: '', version: '', author: '', homepage: '', script: '' }, { onCall: () => {}, onLog: () => {} })).toBe('音源已停止');
  });
});

describe('platform.timer（原生定时器）', () => {
  it('到期回调一次；clearTimeout 后不回调', async () => {
    const { timer } = createRnPlatform();
    const fired: string[] = [];
    timer.setTimeout(() => fired.push('a'), 5);
    const h = timer.setTimeout(() => fired.push('b'), 5);
    timer.clearTimeout(h);
    expect(native.timers.size).toBe(1);
    await new Promise((r) => setTimeout(r, 30));
    expect(fired).toEqual(['a']);
    expect(native.timers.size).toBe(0);
  });

  it('同一个回调不会因为重复事件触发两次', async () => {
    const { timer } = createRnPlatform();
    let n = 0;
    const id = timer.setTimeout(() => n++, 0) as number;
    await new Promise((r) => setTimeout(r, 10));
    native.emit('onTimer', { id });
    await new Promise((r) => setImmediate(r));
    expect(n).toBe(1);
  });
});
