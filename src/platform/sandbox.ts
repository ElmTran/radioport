/**
 * 音源沙箱的 RN 实现：modules/lx-native 里的 QuickJS（Kotlin，独立线程）。
 * 接口见 src/core/source/sandbox.ts。
 *
 * 占位：Kotlin 沙箱写好后替换成真实实现。
 */
import type { SandboxFactory, SourceSandbox } from '@/core/source/sandbox';

export const createNativeSandbox: SandboxFactory = (): SourceSandbox => ({
  start: async () => '音源沙箱还没接上',
  send: () => {},
  destroy: () => {},
});
