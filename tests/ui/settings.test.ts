import { beforeEach, describe, expect, it, jest } from '@jest/globals';

import { getPlatform } from '@/core/platform';
import { engine } from '@/player/engine';
import { CACHE_LIMITS, DEFAULT_SETTINGS, parseSettings, playbackSettings, useSettings } from '@/store/settings';

// RN 版 platform 要原生模块，这里换成 Node 版
jest.mock('@/platform', () => ({
  ensurePlatform: () => {
    const { setPlatform } = jest.requireActual<typeof import('@/core/platform')>('@/core/platform');
    const { createNodePlatform } = jest.requireActual<typeof import('../support/node-platform')>('../support/node-platform');
    setPlatform(createNodePlatform());
  },
}));

describe('parseSettings', () => {
  it('没有存过、存坏了时用默认值', () => {
    for (const raw of [undefined, '', '{坏', 'null', '[]', '3']) {
      expect(parseSettings(raw)).toEqual(DEFAULT_SETTINGS);
    }
  });

  it('原样读回', () => {
    const s = { quality: 'flac', allowFallback: false, cacheLimit: CACHE_LIMITS[0], theme: 'dark', reduceMotion: true };
    expect(parseSettings(JSON.stringify(s))).toEqual(s);
  });

  it('某一项不认识时只有这一项回到默认值', () => {
    const raw = JSON.stringify({ quality: '999k', allowFallback: 'yes', cacheLimit: 123, theme: 'sepia', reduceMotion: true });
    expect(parseSettings(raw)).toEqual({ ...DEFAULT_SETTINGS, reduceMotion: true });
  });

  it('比默认值少字段时补上', () => {
    expect(parseSettings(JSON.stringify({ theme: 'light' }))).toEqual({ ...DEFAULT_SETTINGS, theme: 'light' });
  });
});

describe('useSettings', () => {
  beforeEach(() => {
    useSettings.getState().update(DEFAULT_SETTINGS);
  });

  it('改一项就写进存储，重新读回来一样', () => {
    useSettings.getState().update({ theme: 'light', quality: 'flac' });
    expect(useSettings.getState()).toMatchObject({ theme: 'light', quality: 'flac' });
    expect(parseSettings(getPlatform().storage.get('settings'))).toEqual({ ...DEFAULT_SETTINGS, theme: 'light', quality: 'flac' });
  });

  it('取链读到的是最新设置', () => {
    const seen = playbackSettings;
    useSettings.getState().update({ quality: '128k', allowFallback: false });
    expect(seen.quality).toBe('128k');
    expect(seen.allowFallback).toBe(false);
  });

  it('缓存上限变了才通知播放器', () => {
    const limit = jest.spyOn(engine, 'setCacheLimit');
    useSettings.getState().update({ theme: 'dark' });
    expect(limit).not.toHaveBeenCalled();
    useSettings.getState().update({ cacheLimit: CACHE_LIMITS[3] });
    expect(limit).toHaveBeenCalledWith(CACHE_LIMITS[3]);
  });
});
