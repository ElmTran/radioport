/**
 * 音源管理（PRD F1）：导入、持久化、切换、失败和重试、更新提示、删除。
 * 用真实 preload + QuickJS 跑假的音源脚本；网络走注入的假 http，不访问外网。
 */
import { afterEach, beforeEach, describe, expect, it } from '@jest/globals';

import { setPlatform, type HttpRequest, type HttpResponse, type KeyValueStore } from '@/core/platform';
import { SourceManager, type SourceUpdateAlert } from '@/core/source/manager';
import type { SandboxFactory, SourceSandbox } from '@/core/source/sandbox';
import { ScriptInfoError } from '@/core/source/script-info';

import { createNodePlatform } from '../support/node-platform';
import { QuickJSSandbox } from '../support/quickjs-sandbox';

// ---------------------------------------------------------------- 假环境

let respond: (req: HttpRequest) => Promise<HttpResponse>;
const ok = (req: HttpRequest, body: string, statusCode = 200): HttpResponse => ({ statusCode, statusMessage: 'OK', headers: {}, body, url: req.url });

function memoryStore(): KeyValueStore & { map: Map<string, string> } {
  const map = new Map<string, string>();
  return { map, get: (k) => map.get(k), set: (k, v) => void map.set(k, v), delete: (k) => void map.delete(k) };
}

/** 记下每个沙箱有没有被销毁 */
type Tracked = { sandbox: SourceSandbox; destroyed: boolean };
let sandboxes: Tracked[];
const factory: SandboxFactory = () => {
  const sandbox = new QuickJSSandbox();
  const t: Tracked = { sandbox, destroyed: false };
  const destroy = sandbox.destroy.bind(sandbox);
  sandbox.destroy = () => {
    t.destroyed = true;
    destroy();
  };
  sandboxes.push(t);
  return sandbox;
};

const managers: SourceManager[] = [];
function create(storage: KeyValueStore = memoryStore(), f: SandboxFactory = factory): SourceManager {
  const m = new SourceManager(f, { storage, now: () => NOW });
  managers.push(m);
  return m;
}

const NOW = new Date(2026, 10, 5, 21, 7).getTime();

beforeEach(() => {
  sandboxes = [];
  respond = async (req) => ok(req, JSON.stringify({ url: `https://cdn.example.com/${req.url.split('?')[1]}` }));
  setPlatform(createNodePlatform({ http: { request: (req) => respond(req) } }));
});

afterEach(() => {
  managers.splice(0).forEach((m) => m.destroy());
});

const tick = (ms = 0) => new Promise((r) => setTimeout(r, ms));

// ---------------------------------------------------------------- 假脚本

const header = (name: string, extra = '') => `/*!\n * @name ${name}\n * @version 1.0.0\n * @author tester\n${extra} */\n`;

/** 支持 kw、tx；songmid 为 hang 时永远不返回 */
const body = (tag: string) => `
const { EVENT_NAMES, request, on, send } = globalThis.lx;
on(EVENT_NAMES.request, ({ info }) => {
  if (info.musicInfo.songmid === 'hang') return new Promise(() => {});
  return new Promise((resolve, reject) => {
    request('https://api.example.com/url?${tag}-' + info.musicInfo.songmid + '-' + info.type, {}, (err, resp) => err ? reject(err) : resolve(resp.body.url));
  });
});
send(EVENT_NAMES.inited, { sources: {
  kw: { type: 'music', actions: ['musicUrl'], qualitys: ['128k', '320k'] },
  tx: { type: 'music', actions: ['musicUrl'], qualitys: ['128k', '320k', 'flac'] },
} });
`;
const script = (name: string) => header(name) + body(name);

/** 初始化前先请求一次网络，失败就初始化失败 */
const NEEDS_NETWORK =
  header('要联网的音源') +
  `
lx.request('https://api.example.com/init', {}, (err) => {
  if (err) return lx.send(lx.EVENT_NAMES.inited, null);
  lx.send(lx.EVENT_NAMES.inited, { sources: { kw: { type: 'music', actions: ['musicUrl'], qualitys: ['128k'] } } });
});
`;

const ALERTING =
  header('会提醒更新的音源') +
  `
lx.send(lx.EVENT_NAMES.updateAlert, { log: '1.1.0：修复酷我', updateUrl: 'https://example.com/new.js' });
lx.send(lx.EVENT_NAMES.inited, { sources: { kw: { type: 'music', actions: ['musicUrl'], qualitys: ['128k'] } } });
`;

const MUSIC = { name: '晴天', singer: '周杰伦', source: 'tx', songmid: '0039MnYb0qxYhV', interval: '04:29', albumName: '叶惠美', img: '', typeUrl: {}, types: [], _types: {} };

// ---------------------------------------------------------------- 测试

describe('导入', () => {
  it('解析开头注释；id 和 lx 同一个格式；第一个导入的自动启用', async () => {
    const m = create();
    const e = m.importScript(script('音源 A'));
    expect(e.id).toMatch(new RegExp(`^user_api_\\d{3}_${NOW}$`));
    expect(e).toMatchObject({ info: { name: '音源 A', version: '1.0.0', author: 'tester', description: '', homepage: '' }, allowUpdateAlert: true, importedAt: NOW });
    expect(m.snapshot().activeId).toBe(e.id);
    expect(m.snapshot().status[e.id]).toEqual({ state: 'initing' });

    const s = await m.start();
    expect(s).toEqual({
      state: 'ready',
      sources: {
        kw: { type: 'music', actions: ['musicUrl'], qualitys: ['128k', '320k'] },
        tx: { type: 'music', actions: ['musicUrl'], qualitys: ['128k', '320k', 'flac'] },
      },
    });
    expect(m.urlSource()?.qualities('tx')).toEqual(['128k', '320k', 'flac']);
    expect(await m.urlSource()!.getMusicUrl('tx', MUSIC, '320k')).toBe('https://cdn.example.com/音源 A-0039MnYb0qxYhV-320k');
  });

  it('之后导入的不抢当前音源', async () => {
    const m = create();
    const a = m.importScript(script('A'));
    const b = m.importScript(script('B'));
    expect(m.snapshot().list.map((e) => e.id)).toEqual([a.id, b.id]);
    expect(m.snapshot().activeId).toBe(a.id);
    expect(m.snapshot().status[b.id]).toEqual({ state: 'idle' });
  });

  it('没有开头注释的脚本拒绝导入，什么都不存', () => {
    const store = memoryStore();
    const m = create(store);
    expect(() => m.importScript(body('x'))).toThrow(ScriptInfoError);
    expect(m.snapshot().list).toEqual([]);
    expect(store.map.size).toBe(0);
  });

  it('没有 @name 时用 user_api_ 加导入时间', () => {
    const m = create();
    const e = m.importScript('/*\n * @version 2\n */\n' + body('x'));
    expect(e.info.name).toBe('user_api_2026-11-05 21:07');
    expect(e.info.version).toBe('2');
  });

  it('同一份脚本不能导入两次', () => {
    const m = create();
    m.importScript(script('A'));
    expect(() => m.importScript(script('A'))).toThrow('已经导入过');
    expect(m.snapshot().list).toHaveLength(1);
  });

  it('从链接导入', async () => {
    const urls: string[] = [];
    respond = async (req) => {
      urls.push(req.url);
      return req.url.endsWith('/404.js') ? ok(req, 'Not Found', 404) : ok(req, script('在线音源'));
    };
    const m = create();
    const e = await m.importUrl('  https://example.com/latest.js ');
    expect(urls).toEqual(['https://example.com/latest.js']);
    expect(e.info.name).toBe('在线音源');
    await expect(m.importUrl('https://example.com/404.js')).rejects.toThrow('HTTP 404');
    await expect(m.importUrl('example.com/latest.js')).rejects.toThrow('http');
    expect(m.snapshot().list).toHaveLength(1);
  });
});

describe('持久化', () => {
  it('列表、当前音源、提醒开关和脚本在重启后都还在；重启后不自动运行', async () => {
    const store = memoryStore();
    const m1 = create(store);
    const a = m1.importScript(script('A'));
    const b = m1.importScript(script('B'));
    await m1.setActive(b.id);
    m1.setAllowUpdateAlert(a.id, false);
    m1.destroy();

    const m2 = create(store);
    const snap = m2.snapshot();
    expect(snap.list).toEqual([
      { ...a, allowUpdateAlert: false },
      { ...b, allowUpdateAlert: true },
    ]);
    expect(snap.activeId).toBe(b.id);
    expect(m2.getScript(a.id)).toBe(script('A'));
    expect(snap.status).toEqual({ [a.id]: { state: 'idle' }, [b.id]: { state: 'idle' } });
    expect(m2.urlSource()).toBeNull();
    expect(sandboxes).toHaveLength(2);

    expect((await m2.start())?.state).toBe('ready');
    expect(await m2.urlSource()!.getMusicUrl('kw', { ...MUSIC, source: 'kw' }, '128k')).toContain('B-');
  });

  it('存储里的数据坏了就当作空列表', () => {
    const store = memoryStore();
    store.set('sources.list', '{oops');
    expect(create(store).snapshot().list).toEqual([]);
    store.set('sources.list', JSON.stringify([{ id: 1 }, null, { id: 'user_api_1_2', info: { name: 'ok' } }]));
    const m = create(store);
    expect(m.snapshot().list).toEqual([{ id: 'user_api_1_2', info: { name: 'ok', description: '', author: '', homepage: '', version: '' }, allowUpdateAlert: true, importedAt: 0 }]);
    // 记录的当前音源不存在时，用第一个
    expect(m.snapshot().activeId).toBe('user_api_1_2');
  });

  it('脚本丢了：启动时失败，提示重新导入', async () => {
    const store = memoryStore();
    const a = create(store).importScript(script('A'));
    store.delete(`sources.script.${a.id}`);
    const m = create(store);
    expect(await m.start()).toEqual({ state: 'failed', error: '找不到脚本，请重新导入' });
  });
});

describe('切换', () => {
  it('销毁旧的宿主，未完成的取链失败，再启动新的', async () => {
    const m = create();
    const a = m.importScript(script('A'));
    const b = m.importScript(script('B'));
    await m.start();
    const oldSource = m.urlSource()!;
    const pending = oldSource.getMusicUrl('tx', { ...MUSIC, songmid: 'hang' }, '128k');

    const switching = m.setActive(b.id);
    await expect(pending).rejects.toThrow('音源已切换');
    expect(sandboxes[0]!.destroyed).toBe(true);
    expect(m.snapshot().activeId).toBe(b.id);
    expect(m.snapshot().status[a.id]).toEqual({ state: 'idle' });
    expect(m.urlSource()).toBeNull();

    expect((await switching)?.state).toBe('ready');
    expect(sandboxes).toHaveLength(2);
    expect(sandboxes[1]!.destroyed).toBe(false);
    expect(await m.urlSource()!.getMusicUrl('tx', MUSIC, '128k')).toContain('B-');
    // 旧的入口不能再用
    await expect(oldSource.getMusicUrl('tx', MUSIC, '128k')).rejects.toThrow('音源已停止');
  });

  it('还在初始化时切走：旧的 start() 结果是 idle，不会一直挂着', async () => {
    const m = create();
    m.importScript(header('不初始化的音源') + '// 什么也不做');
    const b = m.importScript(script('B'));
    const first = m.start();
    await tick(20);
    const second = m.setActive(b.id);
    expect(await first).toEqual({ state: 'idle' });
    expect((await second)?.state).toBe('ready');
  });

  it('切到当前音源不会重启它', async () => {
    const m = create();
    const a = m.importScript(script('A'));
    await m.start();
    await m.setActive(a.id);
    expect(sandboxes).toHaveLength(1);
  });

  it('切到不存在的音源报错', async () => {
    const m = create();
    await expect(m.setActive('user_api_000_1')).rejects.toThrow('不存在');
  });
});

describe('失败和重试', () => {
  it('脚本执行出错：失败并带上错误信息，没有取链入口', async () => {
    const m = create();
    const e = m.importScript(header('坏音源') + `throw new Error('脚本坏了')`);
    expect(await m.start()).toEqual({ state: 'failed', error: '脚本坏了' });
    expect(m.snapshot().status[e.id]).toEqual({ state: 'failed', error: '脚本坏了' });
    expect(m.urlSource()).toBeNull();
  });

  it('沙箱本身出错也标为失败', async () => {
    const broken: SandboxFactory = () => ({ start: () => Promise.reject(new Error('沙箱起不来')), send: () => {}, destroy: () => {} });
    const m = create(memoryStore(), broken);
    m.importScript(script('A'));
    expect(await m.start()).toEqual({ state: 'failed', error: '沙箱起不来' });
  });

  it('重试会重新启动脚本', async () => {
    let fail = true;
    respond = async (req) => {
      if (fail) throw new Error('网络不通');
      return ok(req, '{}');
    };
    const m = create();
    const e = m.importScript(NEEDS_NETWORK);
    expect(await m.start()).toEqual({ state: 'failed', error: 'Missing required parameter init info' });
    // 失败后再调 start() 不会自动重试
    expect((await m.start())?.state).toBe('failed');
    expect(sandboxes).toHaveLength(1);

    fail = false;
    const retrying = m.retry();
    expect(m.snapshot().status[e.id]).toEqual({ state: 'initing' });
    expect((await retrying)?.state).toBe('ready');
    expect(sandboxes[0]!.destroyed).toBe(true);
    expect(m.urlSource()?.qualities('kw')).toEqual(['128k']);
  });
});

describe('更新提示', () => {
  it('转发当前音源的提示，带上音源 id', async () => {
    const m = create();
    const alerts: SourceUpdateAlert[] = [];
    m.onUpdateAlert((a) => alerts.push(a));
    const e = m.importScript(ALERTING);
    await m.start();
    await tick();
    expect(alerts).toEqual([{ sourceId: e.id, name: '会提醒更新的音源', log: '1.1.0：修复酷我', updateUrl: 'https://example.com/new.js' }]);
  });

  it('关掉提醒的音源不弹', async () => {
    const m = create();
    const alerts: SourceUpdateAlert[] = [];
    m.onUpdateAlert((a) => alerts.push(a));
    const e = m.importScript(ALERTING);
    await m.start();
    await tick();
    expect(alerts).toHaveLength(1);

    m.setAllowUpdateAlert(e.id, false);
    expect(m.snapshot().list[0]?.allowUpdateAlert).toBe(false);
    await m.retry();
    await tick();
    expect(alerts).toHaveLength(1);

    m.setAllowUpdateAlert(e.id, true);
    await m.retry();
    await tick();
    expect(alerts).toHaveLength(2);
  });
});

describe('删除', () => {
  it('删掉当前音源：停掉它，未完成的取链失败，换到剩下的第一个', async () => {
    const store = memoryStore();
    const m = create(store);
    const a = m.importScript(script('A'));
    const b = m.importScript(script('B'));
    const c = m.importScript(script('C'));
    await m.start();
    const pending = m.urlSource()!.getMusicUrl('tx', { ...MUSIC, songmid: 'hang' }, '128k');

    m.remove(a.id);
    await expect(pending).rejects.toThrow('音源已切换');
    expect(sandboxes[0]!.destroyed).toBe(true);
    expect(m.snapshot().list.map((e) => e.id)).toEqual([b.id, c.id]);
    expect(m.snapshot().activeId).toBe(b.id);
    expect(m.snapshot().status[a.id]).toBeUndefined();
    expect(store.get(`sources.script.${a.id}`)).toBeUndefined();
    expect(store.get('sources.active')).toBe(b.id);

    expect((await m.start())?.state).toBe('ready');
    expect(await m.urlSource()!.getMusicUrl('tx', MUSIC, '128k')).toContain('B-');
  });

  it('删掉别的音源不影响当前音源', async () => {
    const m = create();
    m.importScript(script('A'));
    const b = m.importScript(script('B'));
    await m.start();
    m.remove(b.id);
    expect(sandboxes).toHaveLength(1);
    expect(sandboxes[0]!.destroyed).toBe(false);
    expect(m.urlSource()).not.toBeNull();
  });

  it('删光以后没有当前音源', async () => {
    const store = memoryStore();
    const m = create(store);
    const a = m.importScript(script('A'));
    await m.start();
    m.remove(a.id);
    expect(m.snapshot()).toEqual({ list: [], activeId: null, status: {} });
    expect(m.urlSource()).toBeNull();
    expect(await m.start()).toBeNull();
    expect([...store.map.keys()]).toEqual(['sources.list']);
  });
});

describe('订阅', () => {
  it('每次变化通知一次以上，快照换成新对象；没变化时快照不变', async () => {
    const m = create();
    let calls = 0;
    const off = m.subscribe(() => calls++);
    const s0 = m.snapshot();
    expect(m.snapshot()).toBe(s0);
    const e = m.importScript(script('A'));
    expect(calls).toBeGreaterThan(0);
    expect(m.snapshot()).not.toBe(s0);
    await m.start();
    const s1 = m.snapshot();
    expect(s1.status[e.id]?.state).toBe('ready');

    m.setAllowUpdateAlert(e.id, true); // 没变
    expect(m.snapshot()).toBe(s1);
    off();
    const before = calls;
    m.setAllowUpdateAlert(e.id, false);
    expect(calls).toBe(before);
  });
});
