/**
 * 假的 lx-native 原生模块：沙箱用 Node 版 QuickJSSandbox，定时器用 Node 的 setTimeout，
 * 事件和原生模块一样异步投递。用来测 src/platform 里对原生模块的包装（事件分发、销毁、定时器）。
 */
import type { LxNativeEvents, SandboxNativeParams } from '../../modules/lx-native';
import { QuickJSSandbox } from './quickjs-sandbox';

type EventName = keyof LxNativeEvents;
type Listener = (e: never) => void;

export class FakeLxNative {
  readonly sandboxes = new Map<string, QuickJSSandbox>();
  readonly sent: { sandboxId: string; action: string }[] = [];
  readonly timers = new Map<number, ReturnType<typeof setTimeout>>();
  private listeners = new Map<EventName, Set<Listener>>();

  addListener<K extends EventName>(name: K, fn: LxNativeEvents[K]) {
    const set = this.listeners.get(name) ?? new Set();
    set.add(fn as Listener);
    this.listeners.set(name, set);
    return { remove: () => set.delete(fn as Listener) };
  }

  /** 和原生一样异步投递，不在调用方的栈里回调 */
  emit<K extends EventName>(name: K, e: Parameters<LxNativeEvents[K]>[0]): void {
    setImmediate(() => this.listeners.get(name)?.forEach((fn) => (fn as (e: unknown) => void)(e)));
  }

  async sandboxStart(sandboxId: string, params: SandboxNativeParams): Promise<string> {
    this.sandboxes.get(sandboxId)?.destroy();
    const sb = new QuickJSSandbox();
    this.sandboxes.set(sandboxId, sb);
    return sb.start(params, {
      onCall: (action, data) => this.emit('onSandboxCall', { sandboxId, action, data }),
      onLog: (level, message) => this.emit('onSandboxLog', { sandboxId, level, message }),
    });
  }

  sandboxSend(sandboxId: string, action: string, data: string | null): void {
    this.sent.push({ sandboxId, action });
    const sb = this.sandboxes.get(sandboxId);
    setImmediate(() => sb?.send(action, data ?? undefined));
  }

  sandboxDestroy(sandboxId: string): void {
    this.sandboxes.get(sandboxId)?.destroy();
    this.sandboxes.delete(sandboxId);
  }

  timerStart(id: number, ms: number): void {
    this.timerClear(id);
    this.timers.set(
      id,
      setTimeout(() => {
        this.timers.delete(id);
        this.emit('onTimer', { id });
      }, ms),
    );
  }

  timerClear(id: number): void {
    const t = this.timers.get(id);
    if (t) clearTimeout(t);
    this.timers.delete(id);
  }
}
