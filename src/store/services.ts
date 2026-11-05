/**
 * 界面层用到的 core 服务的统一入口：曲库 SDK、歌单库、取链/歌词/封面。
 * 每个入口都先确保 RN 版 platform 已注入，调用方不用操心启动顺序。
 */
import type { Library } from '@/core/data/library';
import { activeUrlSource } from '@/store/sources';
import { OnlineMusic, type OnlineSettings, type UrlSource } from '@/core/music/online';
import { getProvider } from '@/core/sdk/registry';
import type { MusicProvider } from '@/core/sdk/types';
import type { OnlineSource } from '@/core/types/music';
import { getLibrary } from '@/data/driver';
import { ensurePlatform } from '@/platform';

import { playbackSettings } from './settings';

/** 首选音质、自动换源，读设置页的值 */
export const PLAYBACK_SETTINGS: OnlineSettings = playbackSettings;

export function sdk(source: OnlineSource): MusicProvider {
  ensurePlatform();
  return getProvider(source);
}

export function library(): Library {
  ensurePlatform();
  return getLibrary();
}

/**
 * 当前生效的音源（音源页里选中的那个）。第一次调用时顺带启动它；
 * 没有音源、还在初始化或者初始化失败时是 null。
 */
export function currentUrlSource(): UrlSource | null {
  return activeUrlSource();
}

let online: OnlineMusic | null = null;

export function onlineMusic(): OnlineMusic {
  ensurePlatform();
  online ??= new OnlineMusic({ source: currentUrlSource, cache: getLibrary(), settings: () => PLAYBACK_SETTINGS });
  return online;
}
