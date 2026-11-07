/**
 * 把 App 的深浅色设置告诉系统（modules/radioport-system），冷启动的启动图按它选背景色。
 * 原生模块不在（开发时没重新编译）也不影响使用，只是启动图回到跟随系统。
 */
import type { ThemePreference } from '@/store/settings';

import RadioportSystem from '../../modules/radioport-system';

export function setSystemNightMode(mode: ThemePreference): void {
  try {
    RadioportSystem.setNightMode(mode);
  } catch {
    // 没有这个原生模块：忽略
  }
}
