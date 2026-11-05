/**
 * 主题：深色 / 浅色 / 跟随系统，以及"减少动效"。
 *
 * 设置持久化留到 F8（MMKV）时接入；现在只在内存里，默认跟随系统。
 */
import { createContext, use, useMemo, useState, type ReactNode } from 'react';
import { useColorScheme } from 'react-native';
import { useReducedMotion } from 'react-native-reanimated';

import { palettes, type ColorScheme, type Palette } from './tokens';

export type ThemePreference = ColorScheme | 'system';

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
  const [preference, setPreference] = useState<ThemePreference>('system');
  const [appReduced, setReducedMotion] = useState(false);

  const scheme: ColorScheme = preference === 'system' ? (system === 'light' ? 'light' : 'dark') : preference;

  const value = useMemo<ThemeValue>(
    () => ({
      scheme,
      colors: palettes[scheme],
      preference,
      setPreference,
      reducedMotion: systemReduced || appReduced,
      setReducedMotion,
    }),
    [scheme, preference, systemReduced, appReduced],
  );

  return <ThemeContext value={value}>{children}</ThemeContext>;
}

export function useTheme(): ThemeValue {
  const v = use(ThemeContext);
  if (!v) throw new Error('useTheme 必须在 ThemeProvider 里使用');
  return v;
}
