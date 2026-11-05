/**
 * 音源沙箱接口：宿主（host.ts）只依赖这个，不关心底下是哪个 JS 引擎。
 *
 * 实现方负责 PRD §4.2 的启动顺序和原生函数：
 * 1. 新建 QuickJS 上下文，注册 __lx_native_call__ 和 __lx_native_call__* 原生函数（语义见 native-utils.ts）
 * 2. 执行 preload（user-api-preload.js，原样）
 * 3. 调用 lx_setup(key, id, name, description, version, author, homepage, rawScript)
 * 4. 执行用户脚本；抛错时调用 __lx_native__(key, '__run_error__')，并把错误信息返回
 *
 * 实现：
 * - Android：modules/lx-native（Kotlin，QuickJS 跑在独立线程）
 * - Node 测试：tests/support/quickjs-sandbox.ts（quickjs-emscripten）
 */

export type SandboxStartParams = {
  /** 每次启动随机生成，双向通信都要带上 */
  key: string;
  id: string;
  name: string;
  description: string;
  version: string;
  author: string;
  homepage: string;
  script: string;
};

export type SandboxLogLevel = 'log' | 'info' | 'warn' | 'error';

export type SandboxCallbacks = {
  /**
   * 脚本调用了 __lx_native_call__(key, action, data)，且 key 正确。
   * 实现方必须异步回调（不能在脚本的调用栈里同步回调），避免宿主重入 JS 引擎。
   */
  onCall(action: string, data: string): void;
  onLog(level: SandboxLogLevel, message: string): void;
};

export interface SourceSandbox {
  /** 按上面的顺序启动。脚本执行出错时 resolve 为错误信息，成功时为空字符串 */
  start(params: SandboxStartParams, callbacks: SandboxCallbacks): Promise<string>;
  /** 调用 __lx_native__(key, action, data) */
  send(action: string, data?: string): void;
  /** 销毁上下文；之后的 send 静默忽略 */
  destroy(): void;
}

export type SandboxFactory = () => SourceSandbox;
