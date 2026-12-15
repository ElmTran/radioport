/**
 * radioport-system 本地模块（Android）。和系统打交道的零碎功能，App 里从 src/platform 用。
 */
import { NativeModule, requireNativeModule } from 'expo';

declare class RadioportSystemModule extends NativeModule {
  /** 把 App 的深浅色设置告诉系统，冷启动时的启动图按它选背景（Android 12+） */
  setNightMode(mode: 'dark' | 'light' | 'system'): void;
  installUpdate(version: string, sha256: string): Promise<'invalid' | 'signature' | 'permission' | 'ready' | 'opened'>;
  openInstallSettings(): Promise<void>;
}

export default requireNativeModule<RadioportSystemModule>('RadioportSystem');
