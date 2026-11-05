/**
 * 音源管理（PRD F1）：导入、删除、切换、状态、更新提示、持久化。
 * 行为参考 lx `src/utils/data.ts`（addUserApi、removeUserApi）、`src/core/userApi.ts`、`src/core/apiSource.ts`。
 *
 * - 同一时间只运行当前音源。切换时先销毁旧的宿主（还没返回的取链请求全部失败），再启动新的。
 * - 只要列表不空就一定有一个当前音源：第一个导入的自动成为当前音源；删掉当前音源时换到列表里的第一个（和 lx 一致）。
 * - 启动是懒的：构造时只读列表，不运行脚本；调用 start()、setActive() 时才启动。
 * - 存储：列表和脚本分开存，改"更新提醒"开关时不用重写几十 KB 的脚本。
 *
 * 和 lx 的区别：
 * - "不再提醒"在弹提示时读最新的开关（lx 读的是启动时的副本，改了要重启音源才生效）。
 * - 导入第一个音源时直接启用（lx 有内置源，导入后不自动切换；我们没有内置源）。
 * - 同一份脚本不能导入两次（lx 会多出一个一样的音源）。
 */
import { getPlatform, type KeyValueStore } from '../platform';
import { hostUrlSource, type UrlSource } from '../music/online';
import { SourceHost, type SourceStatus, type UpdateAlert } from './host';
import type { SandboxFactory } from './sandbox';
import { newSourceInfo, type ScriptInfo } from './script-info';

/** lx 最多 20 个（ImportBtn.tsx） */
export const MAX_SOURCES = 20;
/** lx 在线导入的上限（ScriptImportOnline.tsx） */
export const MAX_SCRIPT_LENGTH = 9_000_000;
export const URL_IMPORT_TIMEOUT = 15_000;

const KEY_LIST = 'sources.list';
const KEY_ACTIVE = 'sources.active';
const scriptKey = (id: string) => `sources.script.${id}`;

export type SourceEntry = {
  /** lx 的格式：user_api_<3 位随机数>_<导入时间戳> */
  id: string;
  info: ScriptInfo;
  /** 脚本调用 updateAlert 时是否弹提示 */
  allowUpdateAlert: boolean;
  /** 导入时间，毫秒时间戳 */
  importedAt: number;
};

/** idle：这次运行还没启动过，或者已经切走了 */
export type SourceState = { state: 'idle' } | SourceStatus;

export type SourcesSnapshot = {
  readonly list: readonly SourceEntry[];
  readonly activeId: string | null;
  /** 每个音源的状态。只有当前音源会是 idle 以外的状态 */
  readonly status: Readonly<Record<string, SourceState>>;
};

export type SourceUpdateAlert = UpdateAlert & { sourceId: string };

export class SourceImportError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SourceImportError';
  }
}

export type SourceManagerOptions = {
  /** 默认 getPlatform().storage */
  storage?: KeyValueStore;
  /** 默认 Date.now，测试里固定时间 */
  now?: () => number;
};

const IDLE: SourceState = { state: 'idle' };

/** 正在运行的音源。从启动到被切走（或删除、重试）为止 */
type Run = {
  id: string;
  host: SourceHost | null;
  /** 初始化结束（成功、失败，或者还没结束就被切走）时 resolve */
  done: Promise<SourceState>;
  stop: () => void;
  url: UrlSource | null;
};

export class SourceManager {
  private readonly storage: KeyValueStore;
  private readonly now: () => number;
  private list: SourceEntry[];
  private activeId: string | null;
  private status: Record<string, SourceState> = {};
  private run: Run | null = null;
  private snap: SourcesSnapshot;
  private readonly changeListeners = new Set<() => void>();
  private readonly alertListeners = new Set<(a: SourceUpdateAlert) => void>();

  constructor(
    private readonly factory: SandboxFactory,
    opts: SourceManagerOptions = {},
  ) {
    this.storage = opts.storage ?? getPlatform().storage;
    this.now = opts.now ?? Date.now;
    this.list = readList(this.storage);
    const active = this.storage.get(KEY_ACTIVE);
    this.activeId = this.list.find((e) => e.id === active)?.id ?? this.list[0]?.id ?? null;
    this.snap = this.buildSnapshot();
  }

  // ---------------------------------------------------------------- 读

  /** 不可变快照，有变化时换成新对象（可以直接交给 Zustand / useSyncExternalStore） */
  snapshot(): SourcesSnapshot {
    return this.snap;
  }

  /** 列表、当前音源、状态有任何变化时调用 */
  subscribe(fn: () => void): () => void {
    this.changeListeners.add(fn);
    return () => this.changeListeners.delete(fn);
  }

  /** 当前音源要求弹更新提示，而且这个音源没有关掉提示 */
  onUpdateAlert(fn: (a: SourceUpdateAlert) => void): () => void {
    this.alertListeners.add(fn);
    return () => this.alertListeners.delete(fn);
  }

  getScript(id: string): string | undefined {
    return this.storage.get(scriptKey(id));
  }

  /** 当前音源可用时返回它的取链入口，否则 null（没有音源、没启动、还在初始化、初始化失败） */
  urlSource(): UrlSource | null {
    const run = this.run;
    if (!run || run.id !== this.activeId || this.status[run.id]?.state !== 'ready') return null;
    return run.url;
  }

  // ---------------------------------------------------------------- 导入

  /** 导入脚本文本。开头没有 /* *\/ 注释时抛 ScriptInfoError。列表原来是空的就直接启用它 */
  importScript(script: string): SourceEntry {
    if (this.list.length >= MAX_SOURCES) throw new SourceImportError(`最多只能导入 ${MAX_SOURCES} 个音源，先删掉一些旧的`);
    if (script.length > MAX_SCRIPT_LENGTH) throw new SourceImportError('脚本太大');
    const now = this.now();
    const { id, ...info } = newSourceInfo(script, new Date(now));
    if (this.list.some((e) => this.getScript(e.id) === script)) throw new SourceImportError('这个脚本已经导入过了');
    const entry: SourceEntry = { id, info, allowUpdateAlert: true, importedAt: now };
    // 先存脚本再存列表：中途失败时列表里不会出现没有脚本的音源
    this.storage.set(scriptKey(id), script);
    this.list = [...this.list, entry];
    this.saveList();
    const first = !this.activeId;
    if (first) {
      this.activeId = id;
      this.storage.set(KEY_ACTIVE, id);
    }
    this.changed();
    if (first) void this.start();
    return entry;
  }

  /** 从链接下载脚本再导入 */
  async importUrl(url: string): Promise<SourceEntry> {
    const u = url.trim();
    if (!/^https?:\/\//i.test(u)) throw new SourceImportError('请输入 http 或 https 开头的链接');
    const resp = await getPlatform().http.request({ url: u, method: 'get', timeout: URL_IMPORT_TIMEOUT });
    if (resp.statusCode < 200 || resp.statusCode >= 300) throw new SourceImportError(`下载失败：HTTP ${resp.statusCode}`);
    if (typeof resp.body !== 'string') throw new SourceImportError('下载到的不是文本');
    return this.importScript(resp.body);
  }

  // ---------------------------------------------------------------- 管理

  /**
   * 启动当前音源（懒启动的入口）。已经在运行就直接返回它的初始化结果，可以重复调用。
   * 没有音源时返回 null。不会 reject。
   */
  start(): Promise<SourceState | null> {
    const id = this.activeId;
    if (!id) return Promise.resolve(null);
    if (this.run?.id === id) return this.run.done;
    return this.launch(id);
  }

  /** 切换当前音源：销毁旧的宿主（未完成的取链请求失败），启动新的 */
  setActive(id: string): Promise<SourceState | null> {
    if (!this.list.some((e) => e.id === id)) return Promise.reject(new Error('音源不存在'));
    if (id !== this.activeId) {
      this.stopRun();
      this.activeId = id;
      this.storage.set(KEY_ACTIVE, id);
      this.changed();
    }
    return this.start();
  }

  /** 重新启动当前音源（初始化失败后重试） */
  retry(): Promise<SourceState | null> {
    this.stopRun();
    return this.start();
  }

  /** 删除音源。删的是当前音源时，停掉它并换到剩下的第一个 */
  remove(id: string): void {
    if (!this.list.some((e) => e.id === id)) return;
    const wasActive = id === this.activeId;
    if (wasActive) this.stopRun();
    this.list = this.list.filter((e) => e.id !== id);
    this.saveList();
    this.storage.delete(scriptKey(id));
    const { [id]: _removed, ...rest } = this.status;
    this.status = rest;
    if (wasActive) {
      this.activeId = this.list[0]?.id ?? null;
      if (this.activeId) this.storage.set(KEY_ACTIVE, this.activeId);
      else this.storage.delete(KEY_ACTIVE);
    }
    this.changed();
    if (wasActive) void this.start();
  }

  setAllowUpdateAlert(id: string, allow: boolean): void {
    let hit = false;
    this.list = this.list.map((e) => {
      if (e.id !== id || e.allowUpdateAlert === allow) return e;
      hit = true;
      return { ...e, allowUpdateAlert: allow };
    });
    if (!hit) return;
    this.saveList();
    this.changed();
  }

  /** 停掉正在运行的音源，清掉监听。之后不要再用这个实例 */
  destroy(): void {
    this.stopRun();
    this.changeListeners.clear();
    this.alertListeners.clear();
  }

  // ---------------------------------------------------------------- 内部

  private launch(id: string): Promise<SourceState> {
    const entry = this.list.find((e) => e.id === id)!;
    let stop!: () => void;
    const stopped = new Promise<SourceState>((resolve) => {
      stop = () => resolve(IDLE);
    });
    const run: Run = { id, host: null, done: stopped, stop, url: null };
    this.run = run;
    this.setStatus(id, { state: 'initing' });

    const script = this.getScript(id);
    if (script == null) {
      const failed: SourceState = { state: 'failed', error: '找不到脚本，请重新导入' };
      this.setStatus(id, failed);
      run.done = Promise.resolve(failed);
      return run.done;
    }

    const host = new SourceHost(this.factory, { ...entry.info, id });
    run.host = host;
    run.url = hostUrlSource(host);
    const live = () => this.run === run;
    host.on('status', (s) => {
      if (live() && s.state !== 'initing') this.setStatus(id, s);
    });
    host.on('updateAlert', (a) => {
      // 读最新的开关：弹之前用户可能已经点了"不再提醒"
      if (!live() || !this.list.find((e) => e.id === id)?.allowUpdateAlert) return;
      const alert: SourceUpdateAlert = { ...a, sourceId: id };
      for (const fn of [...this.alertListeners]) fn(alert);
    });
    host.on('log', (level, message) => {
      // 脚本的 console.error 不当作 App 的错误（开发包里会弹红框）
      getPlatform().log(level === 'error' || level === 'warn' ? 'info' : 'debug', `[音源 ${entry.info.name}] ${message}`);
    });

    const started = host.start(script).then(
      (s): SourceState => s,
      (err: unknown): SourceState => {
        // 沙箱本身出错（不是脚本的错）：宿主还停在 initing，销毁它，直接标为失败
        host.destroy();
        const failed: SourceState = { state: 'failed', error: err instanceof Error ? err.message : String(err) };
        if (live()) this.setStatus(id, failed);
        return failed;
      },
    );
    run.done = Promise.race([started, stopped]);
    return run.done;
  }

  private stopRun(): void {
    const run = this.run;
    if (!run) return;
    this.run = null;
    run.host?.destroy();
    run.stop();
    if (this.status[run.id] && this.status[run.id]!.state !== 'idle') this.setStatus(run.id, IDLE);
  }

  private setStatus(id: string, s: SourceState): void {
    this.status = { ...this.status, [id]: s };
    this.changed();
  }

  private saveList(): void {
    this.storage.set(KEY_LIST, JSON.stringify(this.list));
  }

  private buildSnapshot(): SourcesSnapshot {
    const status: Record<string, SourceState> = {};
    for (const e of this.list) status[e.id] = this.status[e.id] ?? IDLE;
    return { list: this.list, activeId: this.activeId, status };
  }

  private changed(): void {
    this.snap = this.buildSnapshot();
    for (const fn of [...this.changeListeners]) fn();
  }
}

function readList(storage: KeyValueStore): SourceEntry[] {
  let raw: unknown;
  try {
    raw = JSON.parse(storage.get(KEY_LIST) ?? '[]');
  } catch {
    return [];
  }
  if (!Array.isArray(raw)) return [];
  const out: SourceEntry[] = [];
  for (const e of raw as Partial<SourceEntry>[]) {
    if (!e || typeof e !== 'object' || typeof e.id !== 'string' || !e.info || typeof e.info !== 'object') continue;
    const info: Partial<ScriptInfo> = e.info;
    out.push({
      id: e.id,
      info: {
        name: String(info.name ?? ''),
        description: String(info.description ?? ''),
        author: String(info.author ?? ''),
        homepage: String(info.homepage ?? ''),
        version: String(info.version ?? ''),
      },
      allowUpdateAlert: e.allowUpdateAlert !== false,
      importedAt: typeof e.importedAt === 'number' ? e.importedAt : 0,
    });
  }
  return out;
}
