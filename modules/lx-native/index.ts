/**
 * lx-native 本地模块的 JS 接口（Android）。
 *
 * - 加密和压缩：语义见 src/core/platform.ts。字节都用 base64 过桥，src/platform 负责和 Uint8Array 互转
 * - 音源沙箱：QuickJS，每个沙箱一条独立线程。由 src/platform/sandbox.ts 包装成 SourceSandbox
 * - 定时器：后台也能按时触发（RN 的 setTimeout 在 App 退到后台后停摆）。由 src/platform/index.ts 包装成 platform.timer
 */
import { NativeModule, requireNativeModule } from 'expo';

/** 和 src/core/source/sandbox.ts 的 SandboxStartParams 一致 */
export type SandboxNativeParams = {
  key: string;
  id: string;
  name: string;
  description: string;
  version: string;
  author: string;
  homepage: string;
  script: string;
};

export type LxNativeEvents = {
  /** 脚本调用了 __lx_native_call__(key, action, data)，且 key 正确 */
  onSandboxCall(e: { sandboxId: string; action: string; data: string }): void;
  /** 脚本的 console 输出，以及沙箱自己的错误日志 */
  onSandboxLog(e: { sandboxId: string; level: 'log' | 'info' | 'warn' | 'error'; message: string }): void;
  /** timerStart 设的定时器到期 */
  onTimer(e: { id: number }): void;
};

declare class LxNativeModule extends NativeModule<LxNativeEvents> {
  aesEncrypt(dataB64: string, keyB64: string, ivB64: string, mode: string): string;
  aesDecrypt(dataB64: string, keyB64: string, ivB64: string, mode: string): string;
  rsaEncrypt(dataB64: string, publicKey: string, padding: string): string;
  md5(text: string): string;
  sha1(text: string): string;
  inflate(dataB64: string): string;
  inflateRaw(dataB64: string): string;
  deflateRaw(dataB64: string): string;
  gunzip(dataB64: string): string;

  /** 新建沙箱并按 PRD §4.2 的顺序启动。resolve 为脚本的错误信息，成功时为空字符串。同一个 id 已经存在时先销毁旧的 */
  sandboxStart(sandboxId: string, params: SandboxNativeParams): Promise<string>;
  /** 调用 __lx_native__(key, action, data)。投递到沙箱线程，立即返回；沙箱不存在时忽略 */
  sandboxSend(sandboxId: string, action: string, data: string | null): void;
  /** 取消定时器、销毁上下文、结束线程 */
  sandboxDestroy(sandboxId: string): void;

  /** ms 毫秒后发 onTimer { id }。id 由调用方分配，重复时覆盖之前的 */
  timerStart(id: number, ms: number): void;
  timerClear(id: number): void;
}

export default requireNativeModule<LxNativeModule>('LxNative');
