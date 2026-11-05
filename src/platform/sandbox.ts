/**
 * 音源沙箱的 RN 实现：modules/lx-native 里的 QuickJS（Kotlin，每个沙箱一条独立线程）。
 * 接口见 src/core/source/sandbox.ts，Node 测试版是 tests/support/quickjs-sandbox.ts。
 *
 * 每个实例对应一个原生沙箱 id；原生事件按 id 分发。原生事件本身是异步投递的，
 * 宿主在回调里调用 send() 也只是把消息排进沙箱线程的队列，不会重入 QuickJS。
 */
import LxNative from '../../modules/lx-native';
import type { SandboxCallbacks, SandboxFactory, SandboxStartParams, SourceSandbox } from '@/core/source/sandbox';

const routes = new Map<string, SandboxCallbacks>();
let listening = false;

/** 全局只订阅一次，按沙箱 id 分发 */
function listen(): void {
  if (listening) return;
  listening = true;
  LxNative.addListener('onSandboxCall', ({ sandboxId, action, data }) => routes.get(sandboxId)?.onCall(action, data ?? ''));
  LxNative.addListener('onSandboxLog', ({ sandboxId, level, message }) => routes.get(sandboxId)?.onLog(level, message));
}

let seq = 0;

class NativeSandbox implements SourceSandbox {
  private readonly id = `sandbox_${Date.now().toString(36)}_${(seq++).toString(36)}`;
  private state: 'new' | 'started' | 'destroyed' = 'new';

  async start(params: SandboxStartParams, callbacks: SandboxCallbacks): Promise<string> {
    if (this.state !== 'new') return this.state === 'destroyed' ? '音源已停止' : '沙箱已经启动过了';
    this.state = 'started';
    listen();
    routes.set(this.id, callbacks);
    try {
      return await LxNative.sandboxStart(this.id, params);
    } catch (e) {
      return `音源沙箱启动失败：${e instanceof Error ? e.message : String(e)}`;
    }
  }

  send(action: string, data?: string): void {
    if (this.state !== 'started') return;
    LxNative.sandboxSend(this.id, action, data ?? null);
  }

  destroy(): void {
    if (this.state === 'destroyed') return;
    const started = this.state === 'started';
    this.state = 'destroyed';
    routes.delete(this.id);
    if (started) LxNative.sandboxDestroy(this.id);
  }
}

export const createNativeSandbox: SandboxFactory = () => new NativeSandbox();
