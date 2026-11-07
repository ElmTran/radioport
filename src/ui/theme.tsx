/**
 * 主题：深色 / 浅色 / 跟随系统，以及"减少动效"。两项都存在设置里（store/settings.ts）。
 */
import { createContext, use, useEffect, useMemo, type ReactNode } from 'react';
import { useColorScheme } from 'react-native';
import { useReducedMotion } from 'react-native-reanimated';

import { setSystemNightMode } from '@/platform/night-mode';
import { useSettings, type ThemePreference } from '@/store/settings';

import { palettes, type ColorScheme, type Palette } from './tokens';

export type { ThemePreference };

type ThemeValue = {
  scheme: ColorScheme;
  colors: Palette;
  preference: ThemePreference;
  setPreference: (p: ThemePreference) => void;
  /** 系统"移除动画"或 App 内开关，任一打开就是 true */
  reducedMotion: boolean;
  setReducedMotion: (v: boolean) => void;
};

const ThemeContext = createContext<ThemeValue | null>(null);

export function ThemeProvider({ children }: { children: ReactNode }) {
  const system = useColorScheme();
  const systemReduced = useReducedMotion();
  const preference = useSettings((s) => s.theme);
  const appReduced = useSettings((s) => s.reduceMotion);
  const update = useSettings((s) => s.update);

  const scheme: ColorScheme = preference === 'system' ? (system === 'light' ? 'light' : 'dark') : preference;

  // 启动图是系统在 App 跑起来之前画的，只认系统记下的深浅色：每次改设置（和每次启动）都同步一次
  useEffect(() => setSystemNightMode(preference), [preference]);

  const value = useMemo<ThemeValue>(
    () => ({
      scheme,
      colors: palettes[scheme],
      preference,
      setPreference: (theme) => update({ theme }),
      reducedMotion: systemReduced || appReduced,
      setReducedMotion: (reduceMotion) => update({ reduceMotion }),
    }),
    [scheme, preference, systemReduced, appReduced, update],
  );

  return <ThemeContext value={value}>{children}</ThemeContext>;
}

export function useTheme(): ThemeValue {
  const v = use(ThemeContext);
  if (!v) throw new Error('useTheme 必须在 ThemeProvider 里使用');
  return v;
}
