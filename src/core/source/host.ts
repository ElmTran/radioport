/**
 * 音源宿主（PRD §4.2–4.4）：管理一个音源脚本的生命周期，处理双向协议。
 * 行为对照 lx `src/core/init/userApi/index.ts`，和 JS 引擎无关（引擎由 SourceSandbox 提供）。
 *
 * 同一时间只运行一个音源：切换时先 destroy() 旧的宿主，未完成的取链请求全部失败。
 */
import { getPlatform } from '../platform';
import type { OldMusicInfo } from '../music/convert';
import type { SandboxFactory, SourceSandbox } from './sandbox';
import { performScriptRequest, type ScriptRequestOptions } from './script-request';
import type { ScriptInfo } from './script-info';

export const URL_REQUEST_TIMEOUT = 20_000;
/** 脚本迟迟不调用 lx.send('inited') 时判定失败。lx 没有这个限制，会一直等 */
export const INIT_TIMEOUT = 20_000;

export type SourcePlatformInfo = { type: 'music'; actions: string[]; qualitys: string[] };

export type SourceStatus =
  | { state: 'initing' }
  | { state: 'ready'; sources: Record<string, SourcePlatformInfo> }
  | { state: 'failed'; error: string };

export type UpdateAlert = { name: string; log: string; updateUrl?: string };

export type HostEvents = {
  status: (s: SourceStatus) => void;
  updateAlert: (a: UpdateAlert) => void;
  log: (level: string, message: string) => void;
};

export class SourceError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SourceError';
  }
}

type Pending = { resolve: (v: unknown) => void; reject: (e: Error) => void; timer: unknown };

export class SourceHost {
  private sandbox: SourceSandbox | null = null;
  private status: SourceStatus = { state: 'initing' };
  private pending = new Map<string, Pending>();
  private scriptRequests = new Map<string, AbortController>();
  private listeners: { [K in keyof HostEvents]: Set<HostEvents[K]> } = {
    status: new Set(),
    updateAlert: new Set(),
    log: new Set(),
  };
  private initTimer: unknown = null;
  private alerted = false;
  private destroyed = false;

  constructor(
    private factory: SandboxFactory,
    readonly info: ScriptInfo & { id: string },
  ) {}

  on<K extends keyof HostEvents>(event: K, fn: HostEvents[K]): () => void {
    this.listeners[event].add(fn);
    return () => this.listeners[event].delete(fn);
  }

  getStatus(): SourceStatus {
    return this.status;
  }

  /** 启动脚本，等到初始化成功或失败 */
  async start(script: string): Promise<SourceStatus> {
    const timer = getPlatform().timer;
    this.setStatus({ state: 'initing' });
    const sandbox = this.factory();
    this.sandbox = sandbox;
    const done = new Promise<SourceStatus>((resolve) => {
      const off = this.on('status', (s) => {
        if (s.state === 'initing') return;
        off();
        resolve(s);
      });
    });
    this.initTimer = timer.setTimeout(() => this.fail('初始化超时'), INIT_TIMEOUT);

    const key = randomKey();
    const error = await sandbox.start(
      { key, id: this.info.id, name: this.info.name, description: this.info.description, version: this.info.version, author: this.info.author, homepage: this.info.homepage, script },
      {
        onCall: (action, data) => this.handleCall(action, data),
        onLog: (level, message) => this.emit('log', level, message),
      },
    );
    if (error) this.fail(error);
    return done;
  }

  /**
   * 取链（PRD §4.3）。musicInfo 必须是旧格式（toOldMusicInfo 转出来的）。
   * 20 秒超时；音源切换或销毁时立即失败。
   */
  getMusicUrl(source: string, musicInfo: OldMusicInfo, quality: string): Promise<string> {
    const s = this.status;
    if (this.destroyed || !this.sandbox) return Promise.reject(new SourceError('音源已停止'));
    if (s.state !== 'ready') return Promise.reject(new SourceError(s.state === 'failed' ? `音源不可用：${s.error}` : '音源还在初始化'));
    if (!s.sources[source]?.actions.includes('musicUrl')) return Promise.reject(new SourceError(`当前音源不支持这个平台：${source}`));

    const requestKey = `request__${Math.random().toString().substring(2)}`;
    const timer = getPlatform().timer;
    const result = new Promise<unknown>((resolve, reject) => {
      this.pending.set(requestKey, {
        resolve,
        reject,
        timer: timer.setTimeout(() => {
          if (!this.pending.delete(requestKey)) return;
          reject(new SourceError('取链超时'));
        }, URL_REQUEST_TIMEOUT),
      });
    });
    this.sandbox.send('request', JSON.stringify({ requestKey, data: { source, action: 'musicUrl', info: { type: quality, musicInfo } } }));
    return result.then((r) => {
      const url = (r as { data?: { url?: unknown } } | null)?.data?.url;
      if (typeof url !== 'string') throw new SourceError('音源返回的数据格式不对');
      return url;
    });
  }

  /** 销毁：未完成的取链请求全部失败，脚本发起的 HTTP 全部取消 */
  destroy(): void {
    if (this.destroyed) return;
    this.destroyed = true;
    const timer = getPlatform().timer;
    if (this.initTimer) timer.clearTimeout(this.initTimer);
    for (const [, p] of this.pending) {
      timer.clearTimeout(p.timer);
      p.reject(new SourceError('音源已切换'));
    }
    this.pending.clear();
    for (const [, ac] of this.scriptRequests) ac.abort();
    this.scriptRequests.clear();
    this.sandbox?.destroy();
    this.sandbox = null;
    for (const set of Object.values(this.listeners)) set.clear();
  }

  // ------------------------------------------------------------------ 协议

  private handleCall(action: string, raw: string): void {
    if (this.destroyed) return;
    let data: unknown;
    try {
      data = raw == null ? undefined : JSON.parse(raw);
    } catch {
      this.emit('log', 'error', `无法解析脚本消息：${action}`);
      return;
    }
    switch (action) {
      case 'init':
        return this.handleInit(data as { status: boolean; info: { sources?: Record<string, SourcePlatformInfo> } | null; errorMessage?: string });
      case 'request':
        return this.handleScriptRequest(data as { requestKey: string; url: string; options: ScriptRequestOptions });
      case 'cancelRequest':
        return this.cancelScriptRequest(data as string);
      case 'response':
        return this.handleResponse(data as { requestKey: string; status: boolean; result?: unknown; errorMessage?: string });
      case 'showUpdateAlert':
        return this.handleUpdateAlert(data as UpdateAlert);
      default:
        this.emit('log', 'warn', `未知的脚本消息：${action}`);
    }
  }

  private handleInit(d: { status: boolean; info: { sources?: Record<string, SourcePlatformInfo> } | null; errorMessage?: string }) {
    if (this.status.state !== 'initing') return;
    if (this.initTimer) getPlatform().timer.clearTimeout(this.initTimer);
    if (d.status && d.info?.sources) this.setStatus({ state: 'ready', sources: d.info.sources });
    else this.fail(d.errorMessage || '初始化失败');
  }

  private handleScriptRequest({ requestKey, url, options }: { requestKey: string; url: string; options: ScriptRequestOptions }) {
    const ac = new AbortController();
    this.scriptRequests.set(requestKey, ac);
    performScriptRequest(url, options ?? {}, ac.signal)
      .then(
        (response) => ({ requestKey, error: null, response }),
        (err: Error) => ({ requestKey, error: err?.message ?? String(err), response: null }),
      )
      .then((msg) => {
        // 被取消的请求不回复（和 lx 一致）
        if (!this.scriptRequests.delete(requestKey) || this.destroyed) return;
        this.sandbox?.send('response', JSON.stringify(msg));
      });
  }

  private cancelScriptRequest(requestKey: string) {
    const ac = this.scriptRequests.get(requestKey);
    if (!ac) return;
    this.scriptRequests.delete(requestKey);
    ac.abort();
  }

  private handleResponse({ requestKey, status, result, errorMessage }: { requestKey: string; status: boolean; result?: unknown; errorMessage?: string }) {
    const p = this.pending.get(requestKey);
    if (!p) return;
    this.pending.delete(requestKey);
    getPlatform().timer.clearTimeout(p.timer);
    if (status) p.resolve(result);
    else p.reject(new SourceError(errorMessage || '取链失败'));
  }

  private handleUpdateAlert(a: UpdateAlert) {
    if (this.alerted || !a || typeof a.log !== 'string') return;
    this.alerted = true;
    this.emit('updateAlert', { name: a.name || this.info.name, log: a.log, updateUrl: a.updateUrl });
  }

  private fail(error: string) {
    if (this.status.state !== 'initing') return;
    if (this.initTimer) getPlatform().timer.clearTimeout(this.initTimer);
    this.setStatus({ state: 'failed', error });
  }

  private setStatus(s: SourceStatus) {
    this.status = s;
    this.emit('status', s);
  }

  private emit<K extends keyof HostEvents>(event: K, ...args: Parameters<HostEvents[K]>) {
    for (const fn of [...this.listeners[event]]) (fn as (...a: unknown[]) => void)(...args);
  }
}

function randomKey(): string {
  const r = () => Math.random().toString(16).slice(2, 10).padEnd(8, '0');
  return `${r()}-${r().slice(0, 4)}-${r().slice(0, 4)}-${r().slice(0, 4)}-${r()}${r().slice(0, 4)}`;
}
