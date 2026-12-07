/**
 * 设置，存在本机（MMKV）。改一项就写一次，读的时候每项单独校验：
 * 存的值坏了或者是旧版本留下的，只有那一项回到默认值。
 *
 * 中文字体（文楷 / 宋体）还没有：宋体没有内嵌，
 * 而且 tokens 里的字号层级把字体写死了，切换要先改 Text 和 tokens。
 */
import { create } from 'zustand';

import type { OnlineSettings } from '@/core/music/online';
import { getPlatform } from '@/core/platform';
import { ONLINE_SOURCES, QUALITIES, type OnlineSource, type Quality } from '@/core/types/music';
import { ensurePlatform } from '@/platform';
import { engine } from '@/player/engine';

export type ThemePreference = 'dark' | 'light' | 'system';

const MB = 1024 * 1024;

/** 音频缓存上限的可选项，字节 */
export const CACHE_LIMITS = [256 * MB, 512 * MB, 1024 * MB, 2048 * MB, 4096 * MB] as const;

export type Settings = {
  /**
   * 每个平台各自的首选音质。不同音源对同一平台支持的音质不一样（比如星海的网易云没有 24bit），
   * 分开存，换源、切平台时各用各的。没存的平台用 DEFAULT_QUALITY。
   */
  quality: Partial<Record<OnlineSource, Quality>>;
  /** 取不到链接时自动换源 */
  allowFallback: boolean;
  /** 音频缓存上限，字节 */
  cacheLimit: number;
  theme: ThemePreference;
  /** App 内的减少动效。系统的"移除动画"另算，见 ui/theme.tsx */
  reduceMotion: boolean;
  /** 歌词显示翻译 */
  lyricTranslation: boolean;
  /** 歌词显示罗马音。和翻译都打开、都有内容时显示翻译，一行放不下两个 */
  lyricRoman: boolean;
};

/** 没有单独设置过的平台用的音质 */
export const DEFAULT_QUALITY: Quality = '320k';

/** 这个平台的首选音质 */
export function qualityOf(quality: Settings['quality'], source: OnlineSource): Quality {
  return quality[source] ?? DEFAULT_QUALITY;
}

export const DEFAULT_SETTINGS: Settings = {
  quality: {},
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
    quality: parseQuality(v.quality),
    allowFallback: typeof v.allowFallback === 'boolean' ? v.allowFallback : d.allowFallback,
    cacheLimit: CACHE_LIMITS.includes(v.cacheLimit as (typeof CACHE_LIMITS)[number]) ? (v.cacheLimit as number) : d.cacheLimit,
    theme: THEMES.includes(v.theme as ThemePreference) ? (v.theme as ThemePreference) : d.theme,
    reduceMotion: typeof v.reduceMotion === 'boolean' ? v.reduceMotion : d.reduceMotion,
    lyricTranslation: typeof v.lyricTranslation === 'boolean' ? v.lyricTranslation : d.lyricTranslation,
    lyricRoman: typeof v.lyricRoman === 'boolean' ? v.lyricRoman : d.lyricRoman,
  };
}

/**
 * 音质设置。现在按平台分开存；旧版本是一个全局字符串，读到时展开成五个平台都是这个音质，
 * 这样升级后行为不变，用户重新调过的值优先。
 */
function parseQuality(raw: unknown): Partial<Record<OnlineSource, Quality>> {
  if (typeof raw === 'string' && QUALITIES.includes(raw as Quality)) {
    return Object.fromEntries(ONLINE_SOURCES.map((s) => [s, raw as Quality]));
  }
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const out: Partial<Record<OnlineSource, Quality>> = {};
  for (const source of ONLINE_SOURCES) {
    const q = (raw as Record<string, unknown>)[source];
    if (typeof q === 'string' && QUALITIES.includes(q as Quality)) out[source] = q as Quality;
  }
  return out;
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
  quality: (source) => qualityOf(useSettings.getState().quality, source),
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
