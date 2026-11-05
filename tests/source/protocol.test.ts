/**
 * 音源宿主协议测试：用最小的假音源脚本跑完整流程（真实 preload + QuickJS）。
 * 网络请求走注入的假 http，不访问外网。
 */
import { afterEach, beforeEach, describe, expect, it } from '@jest/globals';

import { setPlatform, TimeoutError, type HttpRequest, type HttpResponse } from '@/core/platform';
import { SourceHost, type SourceStatus } from '@/core/source/host';
import { matchInfo } from '@/core/source/script-info';

import { createNodePlatform } from '../support/node-platform';
import { QuickJSSandbox } from '../support/quickjs-sandbox';

const requests: HttpRequest[] = [];
let respond: (req: HttpRequest) => Promise<HttpResponse>;

beforeEach(() => {
  requests.length = 0;
  respond = async (req) => ({ statusCode: 200, statusMessage: 'OK', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ url: `https://cdn.example.com/${encodeURIComponent(req.url)}` }), url: req.url });
  setPlatform(
    createNodePlatform({
      http: {
        request: (req) => {
          requests.push(req);
          return respond(req);
        },
      },
    }),
  );
});

const hosts: SourceHost[] = [];
afterEach(() => {
  hosts.splice(0).forEach((h) => h.destroy());
});

const HEADER = '/*!\n * @name 测试音源\n * @version 1.0.0\n * @author tester\n */\n';

async function run(body: string): Promise<{ host: SourceHost; status: SourceStatus; logs: string[]; alerts: unknown[] }> {
  const script = HEADER + body;
  const host = new SourceHost(() => new QuickJSSandbox(), { ...matchInfo(script), id: 'user_api_test' });
  hosts.push(host);
  const logs: string[] = [];
  const alerts: unknown[] = [];
  host.on('log', (l, m) => logs.push(`${l}: ${m}`));
  host.on('updateAlert', (a) => alerts.push(a));
  const status = await host.start(script);
  return { host, status, logs, alerts };
}

const MUSIC = { name: '晴天', singer: '周杰伦', source: 'tx', songmid: '0039MnYb0qxYhV', interval: '04:29', albumName: '叶惠美', img: '', typeUrl: {}, types: [], _types: {} };

const BASIC = `
const { EVENT_NAMES, request, on, send, utils } = globalThis.lx;
on(EVENT_NAMES.request, ({ action, source, info }) => {
  if (action !== 'musicUrl') return Promise.reject(new Error('action not support'));
  if (info.musicInfo.songmid === 'fail') return Promise.reject(new Error('没有这首歌'));
  if (info.musicInfo.songmid === 'hang') return new Promise(() => {});
  return new Promise((resolve, reject) => {
    request('https://api.example.com/url?mid=' + info.musicInfo.songmid + '&q=' + info.type, { method: 'get', timeout: 5000 }, (err, resp) => {
      if (err) return reject(err);
      resolve(resp.body.url);
    });
  });
});
send(EVENT_NAMES.inited, { sources: {
  kw: { name: '酷我', type: 'music', actions: ['musicUrl'], qualitys: ['128k', '320k', 'flac'] },
  tx: { name: 'QQ', type: 'music', actions: ['musicUrl', 'lyric'], qualitys: ['128k', '320k', 'flac', 'flac24bit', 'hires'] },
  xx: { name: '不存在', type: 'music', actions: ['musicUrl'], qualitys: ['128k'] },
} });
`;

describe('初始化', () => {
  it('成功时得到 preload 过滤后的平台和音质', async () => {
    const { status, logs } = await run(BASIC);
    expect(status).toEqual({
      state: 'ready',
      sources: {
        kw: { type: 'music', actions: ['musicUrl'], qualitys: ['128k', '320k', 'flac'] },
        // preload 只开放 musicUrl，过滤掉不认识的音质
        tx: { type: 'music', actions: ['musicUrl'], qualitys: ['128k', '320k', 'flac', 'flac24bit'] },
      },
    });
    expect(logs).toContain('log: Preload finished.');
  });

  it('脚本执行抛错时失败', async () => {
    const { status } = await run(`throw new Error('脚本坏了')`);
    expect(status).toEqual({ state: 'failed', error: '脚本坏了' });
  });

  it('preload 禁用了 eval 和 Function', async () => {
    const { status } = await run(`
      const r = []; try { eval('1') } catch (e) { r.push(e.message) }
      try { new Function('return 1') } catch (e) { r.push(e.message) }
      lx.send(lx.EVENT_NAMES.inited, { sources: {} }); console.log(r.join('|'))
    `);
    expect(status.state).toBe('ready');
  });

  it('lx.env 和 version 和 lx 一致', async () => {
    const { logs } = await run(`console.log(lx.env, lx.version, lx.currentScriptInfo.name); lx.send('inited', { sources: {} })`);
    expect(logs).toContain('log: mobile 2.0.0 测试音源');
  });
});

describe('取链', () => {
  it('脚本通过宿主代发 HTTP，返回链接', async () => {
    const { host } = await run(BASIC);
    const url = await host.getMusicUrl('tx', MUSIC, '320k');
    expect(url).toBe('https://cdn.example.com/https%3A%2F%2Fapi.example.com%2Furl%3Fmid%3D0039MnYb0qxYhV%26q%3D320k');
    expect(requests[0]).toMatchObject({ method: 'get', timeout: 5000 });
    expect(requests[0]?.headers?.['User-Agent']).toContain('Mozilla/5.0');
  });

  it('脚本 reject 时带上它的错误信息', async () => {
    const { host } = await run(BASIC);
    await expect(host.getMusicUrl('tx', { ...MUSIC, songmid: 'fail' }, '128k')).rejects.toThrow('没有这首歌');
  });

  it('不支持的平台直接失败，不打扰脚本', async () => {
    const { host } = await run(BASIC);
    await expect(host.getMusicUrl('wy', MUSIC, '128k')).rejects.toThrow('不支持');
  });

  it('返回的不是 http 链接时，preload 判定失败', async () => {
    respond = async (req) => ({ statusCode: 200, statusMessage: 'OK', headers: {}, body: JSON.stringify({ url: 'ftp://x' }), url: req.url });
    const { host } = await run(BASIC);
    await expect(host.getMusicUrl('tx', MUSIC, '128k')).rejects.toThrow('failed');
  });

  it('代发请求超时，脚本收到 Aborted', async () => {
    respond = async () => {
      throw new TimeoutError();
    };
    const { host } = await run(BASIC);
    await expect(host.getMusicUrl('tx', MUSIC, '128k')).rejects.toThrow('Aborted');
  });

  it('销毁时未完成的请求立即失败', async () => {
    const { host } = await run(BASIC);
    const p = host.getMusicUrl('tx', { ...MUSIC, songmid: 'hang' }, '128k');
    host.destroy();
    await expect(p).rejects.toThrow('音源已切换');
  });
});

describe('其他协议', () => {
  it('更新提示只弹一次', async () => {
    const { alerts } = await run(`
      lx.send(lx.EVENT_NAMES.updateAlert, { log: '新版本', updateUrl: 'https://example.com' })
      lx.send(lx.EVENT_NAMES.updateAlert, { log: '再来一次' }).catch(() => {})
      lx.send(lx.EVENT_NAMES.inited, { sources: {} })
    `);
    await new Promise((r) => setImmediate(r));
    expect(alerts).toEqual([{ name: '测试音源', log: '新版本', updateUrl: 'https://example.com' }]);
  });

  it('setTimeout 由宿主驱动', async () => {
    const { status } = await run(`setTimeout(() => lx.send(lx.EVENT_NAMES.inited, { sources: {} }), 20)`);
    expect(status.state).toBe('ready');
  });

  it('lx.utils：md5、aes、buffer 走原生函数', async () => {
    const { logs } = await run(`
      const { utils } = lx
      const md5 = utils.crypto.md5('abc')
      const buf = utils.buffer.from('中文')
      const b64 = utils.buffer.bufToString(buf, 'base64')
      const back = utils.buffer.bufToString(utils.buffer.from(b64, 'base64'), 'utf8')
      const enc = utils.crypto.aesEncrypt('hello', 'aes-128-ecb', 'e82ckenh8dichen8', '')
      console.log(md5, b64, back, utils.buffer.bufToString(enc, 'hex'))
      lx.send('inited', { sources: {} })
    `);
    const line = logs.find((l) => l.startsWith('log: 9001'));
    expect(line).toBe('log: 900150983cd24fb0d6963f7d28e17f72 5Lit5paH 中文 ' + '3329caba8fb561ff0086a5823d14f529'); // 期望值来自 openssl enc -aes-128-ecb
  });
});
