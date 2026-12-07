import { beforeEach, describe, expect, it, jest } from '@jest/globals';

import { getPlatform } from '@/core/platform';
import { engine } from '@/player/engine';
import { CACHE_LIMITS, DEFAULT_SETTINGS, formatBytes, parseSettings, playbackSettings, useSettings } from '@/store/settings';

// 真实的 engine 要加载原生模块（radioport-player），这里换成只记录调用的假实现
jest.mock('@/player/engine', () => ({
  engine: {
    setCacheLimit: jest.fn(),
    getCacheSize: jest.fn(async () => 0),
    clearCache: jest.fn(async () => {}),
    addListener: jest.fn(() => () => {}),
  },
}));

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
    const s = {
      quality: { wy: 'flac', kw: '320k' },
      allowFallback: false,
      cacheLimit: CACHE_LIMITS[0],
      theme: 'dark',
      reduceMotion: true,
      lyricTranslation: false,
      lyricRoman: false,
    };
    expect(parseSettings(JSON.stringify(s))).toEqual(s);
  });

  it('旧版本的全局音质字符串展开成五个平台', () => {
    expect(parseSettings(JSON.stringify({ quality: 'flac' })).quality).toEqual({ wy: 'flac', kw: 'flac', kg: 'flac', tx: 'flac', mg: 'flac' });
  });

  it('某一项不认识时只有这一项回到默认值', () => {
    const raw = JSON.stringify({ quality: { wy: '999k', kw: 'hires' }, allowFallback: 'yes', cacheLimit: 123, theme: 'sepia', reduceMotion: true, lyricTranslation: 'no', lyricRoman: 1 });
    expect(parseSettings(raw)).toEqual({ ...DEFAULT_SETTINGS, quality: { kw: 'hires' }, reduceMotion: true });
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
    useSettings.getState().update({ theme: 'light', quality: { wy: 'flac' } });
    expect(useSettings.getState()).toMatchObject({ theme: 'light', quality: { wy: 'flac' } });
    expect(parseSettings(getPlatform().storage.get('settings'))).toEqual({ ...DEFAULT_SETTINGS, theme: 'light', quality: { wy: 'flac' } });
  });

  it('取链读到的是最新设置，音质按平台取', () => {
    const seen = playbackSettings;
    useSettings.getState().update({ quality: { wy: '128k', kw: 'flac' }, allowFallback: false });
    expect(seen.quality('wy')).toBe('128k');
    expect(seen.quality('kw')).toBe('flac');
    // 没单独设置过的平台用默认值
    expect(seen.quality('tx')).toBe('320k');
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

describe('formatBytes', () => {
  const MB = 1024 * 1024;
  it('MB 取整，1 GB 以上一位小数，整数 GB 不带小数', () => {
    expect(formatBytes(0)).toBe('0 MB');
    expect(formatBytes(NaN)).toBe('0 MB');
    expect(formatBytes(1000)).toBe('1 MB');
    expect(formatBytes(300.4 * MB)).toBe('300 MB');
    expect(formatBytes(1024 * MB)).toBe('1 GB');
    expect(formatBytes(1536 * MB)).toBe('1.5 GB');
    expect(CACHE_LIMITS.map(formatBytes)).toEqual(['256 MB', '512 MB', '1 GB', '2 GB', '4 GB']);
  });
});
