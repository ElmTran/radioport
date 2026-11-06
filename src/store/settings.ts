/**
 * 设置（PRD F8），存在本机（MMKV）。改一项就写一次，读的时候每项单独校验：
 * 存的值坏了或者是旧版本留下的，只有那一项回到默认值。
 *
 * 中文字体（文楷 / 宋体）还没有：宋体没有内嵌（DESIGN.md §7.2），
 * 而且 tokens 里的字号层级把字体写死了，切换要先改 Text 和 tokens。
 */
import { create } from 'zustand';

import type { OnlineSettings } from '@/core/music/online';
import { getPlatform } from '@/core/platform';
import { QUALITIES, type Quality } from '@/core/types/music';
import { ensurePlatform } from '@/platform';
import { engine } from '@/player/engine';

export type ThemePreference = 'dark' | 'light' | 'system';

const MB = 1024 * 1024;

/** 音频缓存上限的可选项，字节 */
export const CACHE_LIMITS = [256 * MB, 512 * MB, 1024 * MB, 2048 * MB, 4096 * MB] as const;

export type Settings = {
  /** 首选音质 */
  quality: Quality;
  /** 取不到链接时自动换源 */
  allowFallback: boolean;
  /** 音频缓存上限，字节 */
  cacheLimit: number;
  theme: ThemePreference;
  /** App 内的减少动效。系统的"移除动画"另算，见 ui/theme.tsx */
  reduceMotion: boolean;
  /** 歌词显示翻译（PRD F5） */
  lyricTranslation: boolean;
  /** 歌词显示罗马音（PRD F5）。和翻译都打开、都有内容时显示翻译，一行放不下两个 */
  lyricRoman: boolean;
};

export const DEFAULT_SETTINGS: Settings = {
  quality: '320k',
  allowFallback: true,
  cacheLimit: 1024 * MB,
  theme: 'system',
  reduceMotion: false,
  lyricTranslation: true,
  lyricRoman: true,
};

const THEMES: readonly ThemePreference[] = ['dark', 'light', 'system'];
const KEY = 'settings';

/** 读回存的设置，不认识的值用默认值 */
export function parseSettings(raw: string | undefined): Settings {
  let v: Record<string, unknown> = {};
  try {
    const parsed: unknown = JSON.parse(raw ?? '{}');
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) v = parsed as Record<string, unknown>;
  } catch {
    // 坏了就全部用默认值
  }
  const d = DEFAULT_SETTINGS;
  return {
    quality: QUALITIES.includes(v.quality as Quality) ? (v.quality as Quality) : d.quality,
    allowFallback: typeof v.allowFallback === 'boolean' ? v.allowFallback : d.allowFallback,
    cacheLimit: CACHE_LIMITS.includes(v.cacheLimit as (typeof CACHE_LIMITS)[number]) ? (v.cacheLimit as number) : d.cacheLimit,
    theme: THEMES.includes(v.theme as ThemePreference) ? (v.theme as ThemePreference) : d.theme,
    reduceMotion: typeof v.reduceMotion === 'boolean' ? v.reduceMotion : d.reduceMotion,
    lyricTranslation: typeof v.lyricTranslation === 'boolean' ? v.lyricTranslation : d.lyricTranslation,
    lyricRoman: typeof v.lyricRoman === 'boolean' ? v.lyricRoman : d.lyricRoman,
  };
}

function read(): Settings {
  // 主题在根布局就要读设置；存储出了问题也要能起来，用默认值
  try {
    ensurePlatform();
    return parseSettings(getPlatform().storage.get(KEY));
  } catch {
    return DEFAULT_SETTINGS;
  }
}

type SettingsStore = Settings & { update(patch: Partial<Settings>): void };

export const useSettings = create<SettingsStore>((set, get) => ({
  ...read(),
  update(patch) {
    const { update: _update, ...before } = get();
    const next: Settings = { ...before, ...patch };
    getPlatform().storage.set(KEY, JSON.stringify(next));
    set(next);
    if (next.cacheLimit !== before.cacheLimit) engine.setCacheLimit(next.cacheLimit);
  },
}));

/** 取链用的设置（core/music/online.ts）。每次取链时读最新值 */
export const playbackSettings: OnlineSettings = {
  get quality() {
    return useSettings.getState().quality;
  },
  get allowFallback() {
    return useSettings.getState().allowFallback;
  },
};

/** 缓存大小的显示：MB 取整，1 GB 以上保留一位小数 */
export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 MB';
  if (bytes >= 1024 * MB) {
    const gb = bytes / (1024 * MB);
    return `${Number.isInteger(gb) ? gb : gb.toFixed(1)} GB`;
  }
  return `${Math.max(1, Math.round(bytes / MB))} MB`;
}
