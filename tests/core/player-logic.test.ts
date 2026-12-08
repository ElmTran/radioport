import { describe, expect, it } from '@jest/globals';

import {
  cachedQualities,
  createQueue,
  initialFailure,
  insertNext,
  isSuspiciousCache,
  MAX_CONSECUTIVE_FAILURES,
  move,
  moveTo,
  nextIndex,
  onFailure,
  onPlaying,
  parseSession,
  peekNext,
  peekPrev,
  pickQuality,
  PREV_RESTARTS_AFTER_MS,
  removeAt,
  serializeQueue,
  serializeState,
  step,
  trackCacheKey,
  type FailureCause,
  type FailureState,
} from '@/core/player/logic';

describe('pickQuality', () => {
  const song = { '128k': {}, '320k': {}, flac: {} };

  it('首选音质两边都有时直接用', () => {
    expect(pickQuality('flac', song, ['128k', '320k', 'flac'])).toBe('flac');
  });

  it('首选音质音源不支持时往下找', () => {
    expect(pickQuality('flac', song, ['128k', '320k'])).toBe('320k');
  });

  it('歌曲没有更高音质时往下找', () => {
    expect(pickQuality('flac24bit', song, ['128k', '320k', 'flac', 'flac24bit'])).toBe('flac');
  });

  it('都不满足时用 128k', () => {
    expect(pickQuality('flac', { '128k': {} }, ['128k', '320k', 'flac'])).toBe('128k');
    expect(pickQuality('flac', song, undefined)).toBe('128k');
  });

  it('首选就是 128k 时不往上找', () => {
    expect(pickQuality('128k', song, ['128k', '320k', 'flac'])).toBe('128k');
  });

  it('空间音频、Hi-Res 按高低顺序参与选择', () => {
    const rich = { '128k': {}, '320k': {}, flac: {}, flac24bit: {}, spatial: {}, hires: {} };
    expect(pickQuality('hires', rich, ['128k', '320k', 'flac', 'flac24bit', 'hires'])).toBe('hires');
    // 音源不支持 hires 时先落到 24bit FLAC
    expect(pickQuality('hires', rich, ['128k', '320k', 'flac', 'flac24bit'])).toBe('flac24bit');
    // 只要空间音频时能选到
    expect(pickQuality('spatial', rich, ['128k', '320k', 'flac', 'spatial'])).toBe('spatial');
    // 从空间音频往下会到 320k
    expect(pickQuality('spatial', rich, ['128k', '320k', 'flac'])).toBe('flac');
  });

  it('母带、杜比全景声、192k 这些音源专有的音质也能选', () => {
    const rich = { '128k': {}, '192k': {}, '320k': {}, flac: {}, spatial: {}, atmos: {}, flac24bit: {}, atmos_plus: {}, hires: {}, master: {} };
    const all = ['128k', '192k', '320k', 'flac', 'spatial', 'atmos', 'flac24bit', 'atmos_plus', 'hires', 'master'];
    expect(pickQuality('master', rich, all)).toBe('master');
    expect(pickQuality('atmos_plus', rich, all)).toBe('atmos_plus');
    expect(pickQuality('atmos', rich, all)).toBe('atmos');
    expect(pickQuality('192k', rich, all)).toBe('192k');
    // 音源没有母带时落到 Hi-Res
    expect(pickQuality('master', rich, all.filter((q) => q !== 'master'))).toBe('hires');
    // 192k 往下只剩 128k
    expect(pickQuality('192k', rich, ['128k', '192k'])).toBe('192k');
    expect(pickQuality('192k', rich, ['128k'])).toBe('128k');
  });
});

describe('nextIndex', () => {
  const q = createQueue(['a', 'b', 'c', 'd'], 1);

  it('列表循环：首尾相接', () => {
    expect(nextIndex(q, 'list-loop', 1, true)).toBe(2);
    expect(nextIndex({ ...q, index: 3 }, 'list-loop', 1, true)).toBe(0);
    expect(nextIndex({ ...q, index: 0 }, 'list-loop', -1, false)).toBe(3);
  });

  it('顺序播放：播到末尾自然停止，手动下一首停在最后', () => {
    expect(nextIndex({ ...q, index: 3 }, 'sequence', 1, true)).toBeNull();
    expect(nextIndex({ ...q, index: 3 }, 'sequence', 1, false)).toBe(3);
  });

  it('单曲循环：自然播完重复当前，手动切歌正常前进', () => {
    expect(nextIndex(q, 'single-loop', 1, true)).toBe(1);
    expect(nextIndex(q, 'single-loop', 1, false)).toBe(2);
  });

  it('随机：不选当前，也尽量不选最近播过的', () => {
    const r = { ...q, played: [0] };
    for (const x of [0, 0.3, 0.6, 0.99]) {
      const i = nextIndex(r, 'random', 1, true, () => x);
      expect(i).not.toBe(1);
      expect(i).not.toBe(0);
    }
  });

  it('随机模式下上一首回到真正播过的那首', () => {
    expect(nextIndex({ ...q, played: [3, 0] }, 'random', -1, false)).toBe(0);
  });

  it('空队列返回 null', () => {
    expect(nextIndex(createQueue([]), 'list-loop', 1, true)).toBeNull();
  });
});

describe('队列编辑', () => {
  const same = (a: string, b: string) => a === b;

  it('下一首播放：插到当前曲后面，已在队列里的先移除', () => {
    const q = insertNext(createQueue(['a', 'b', 'c', 'd'], 1), 'd', same);
    expect(q.items).toEqual(['a', 'b', 'd', 'c']);
    expect(q.index).toBe(1);
  });

  it('移除当前曲之前的项，当前下标前移', () => {
    const q = removeAt(createQueue(['a', 'b', 'c'], 2), 0);
    expect(q.items).toEqual(['b', 'c']);
    expect(q.index).toBe(1);
  });

  it('不能移除正在播放的那首', () => {
    const q0 = createQueue(['a', 'b'], 1);
    expect(removeAt(q0, 1)).toBe(q0);
  });

  it('拖动排序后当前曲跟着走', () => {
    expect(move(createQueue(['a', 'b', 'c', 'd'], 1), 1, 3)).toMatchObject({ items: ['a', 'c', 'd', 'b'], index: 3 });
    expect(move(createQueue(['a', 'b', 'c', 'd'], 1), 0, 2)).toMatchObject({ items: ['b', 'c', 'a', 'd'], index: 0 });
    expect(move(createQueue(['a', 'b', 'c', 'd'], 1), 3, 0)).toMatchObject({ items: ['d', 'a', 'b', 'c'], index: 2 });
  });

  it('随机模式记录播放历史', () => {
    const q = moveTo(createQueue(['a', 'b', 'c'], 0), 2, 'random');
    expect(q.played).toEqual([0]);
    expect(moveTo(q, 0, 'random', -1).played).toEqual([]);
  });
});

describe('切歌 step', () => {
  const q = createQueue(['a', 'b', 'c', 'd'], 1);

  it('列表循环：前进、后退、首尾相接', () => {
    expect(step(q, 'list-loop', 1, { auto: true })).toMatchObject({ kind: 'play', queue: { index: 2 } });
    expect(step(q, 'list-loop', -1, { auto: false })).toMatchObject({ kind: 'play', queue: { index: 0 } });
    expect(step({ ...q, index: 3 }, 'list-loop', 1, { auto: false })).toMatchObject({ kind: 'play', queue: { index: 0 } });
  });

  it('单曲循环：播完从头播，手动切歌照常前进', () => {
    expect(step(q, 'single-loop', 1, { auto: true })).toEqual({ kind: 'restart' });
    expect(step(q, 'single-loop', 1, { auto: false })).toMatchObject({ kind: 'play', queue: { index: 2 } });
    expect(step(q, 'single-loop', -1, { auto: false })).toMatchObject({ kind: 'play', queue: { index: 0 } });
  });

  it('顺序播放：播完最后一首停下；在最后一首按下一首不动；在第一首按上一首从头播', () => {
    const last = { ...q, index: 3 };
    expect(step(last, 'sequence', 1, { auto: true })).toEqual({ kind: 'stop' });
    expect(step(last, 'sequence', 1, { auto: false })).toEqual({ kind: 'none' });
    expect(step({ ...q, index: 0 }, 'sequence', -1, { auto: false })).toEqual({ kind: 'restart' });
    expect(step(q, 'sequence', 1, { auto: true })).toMatchObject({ kind: 'play', queue: { index: 2 } });
  });

  it(`上一首：播放超过 ${PREV_RESTARTS_AFTER_MS}ms 时回到开头，否则切到上一首`, () => {
    expect(step(q, 'list-loop', -1, { auto: false, positionMs: PREV_RESTARTS_AFTER_MS + 1 })).toEqual({ kind: 'restart' });
    expect(step(q, 'list-loop', -1, { auto: false, positionMs: PREV_RESTARTS_AFTER_MS })).toMatchObject({ kind: 'play', queue: { index: 0 } });
    // 下一首不受位置影响
    expect(step(q, 'list-loop', 1, { auto: false, positionMs: 60_000 })).toMatchObject({ kind: 'play', queue: { index: 2 } });
    // 随机模式也一样
    expect(step({ ...q, played: [3] }, 'random', -1, { auto: false, positionMs: 10_000 })).toEqual({ kind: 'restart' });
  });

  it('随机：下一首用预先抽好的 upNext，并记进播放历史；上一首回到历史里的那首', () => {
    const r = step(q, 'random', 1, { auto: true, upNext: 3 });
    expect(r).toMatchObject({ kind: 'play', queue: { index: 3, played: [1] } });
    if (r.kind !== 'play') throw new Error('unreachable');
    expect(step(r.queue, 'random', -1, { auto: false })).toMatchObject({ kind: 'play', queue: { index: 1, played: [] } });
  });

  it('随机：upNext 无效（越界、就是当前这首）时重新抽，不选当前', () => {
    for (const upNext of [null, 1, 9, -1]) {
      const r = step(q, 'random', 1, { auto: false, upNext, random: () => 0.5 });
      expect(r.kind).toBe('play');
      if (r.kind === 'play') expect(r.queue.index).not.toBe(1);
    }
  });

  it('只有一首时下一首、上一首都是从头播；空队列停下', () => {
    const one = createQueue(['a']);
    expect(step(one, 'list-loop', 1, { auto: true })).toEqual({ kind: 'restart' });
    expect(step(one, 'list-loop', -1, { auto: false })).toEqual({ kind: 'restart' });
    expect(step(one, 'random', 1, { auto: false })).toEqual({ kind: 'restart' });
    expect(step(createQueue([]), 'list-loop', 1, { auto: true })).toEqual({ kind: 'stop' });
  });

  it('peekNext / peekPrev：界面上相邻的封面和真正会切到的一首一致', () => {
    expect(peekNext(q, 'list-loop')).toBe(2);
    expect(peekPrev(q, 'list-loop')).toBe(0);
    expect(peekNext({ ...q, index: 3 }, 'sequence')).toBeNull();
    expect(peekPrev({ ...q, index: 0 }, 'sequence')).toBeNull();
    expect(peekNext(createQueue(['a']), 'list-loop')).toBeNull();
    expect(peekPrev(q, 'random')).toBeNull();
    expect(peekPrev({ ...q, played: [2, 3] }, 'random')).toBe(3);
    const up = peekNext(q, 'random', () => 0.99);
    expect(up).not.toBeNull();
    expect(step(q, 'random', 1, { auto: false, upNext: up })).toMatchObject({ kind: 'play', queue: { index: up } });
  });
});

describe('音频缓存', () => {
  const song = { '128k': {}, '320k': {}, flac: {} };

  it('缓存 key 是 歌曲 id + 音质', () => {
    expect(trackCacheKey('kw_123', '320k')).toBe('kw_123_320k');
  });

  it('有音源时只看取链会选的那个音质', () => {
    expect(cachedQualities('flac', song, ['128k', '320k'])).toEqual(['320k']);
  });

  it('没有音源时从首选音质往下，歌曲有的都看', () => {
    expect(cachedQualities('flac24bit', song, undefined)).toEqual(['flac', '320k', '128k']);
    expect(cachedQualities('320k', song, undefined)).toEqual(['320k', '128k']);
    expect(cachedQualities('128k', song, undefined)).toEqual(['128k']);
  });

  it('缓存的音频明显比预期短时判定为脏（广告、试听片段）', () => {
    // 5 秒广告 vs 4 分 21 秒的歌
    expect(isSuspiciousCache(5000, 261_000)).toBe(true);
    // 30 秒试听 vs 3 分钟
    expect(isSuspiciousCache(30_000, 200_000)).toBe(true);
    // 正常整首
    expect(isSuspiciousCache(260_000, 261_000)).toBe(false);
    // 预期时长未知、实际时长未知都不判断
    expect(isSuspiciousCache(0, 261_000)).toBe(false);
    expect(isSuspiciousCache(5000, 0)).toBe(false);
    // 本身就是 50 秒的短曲，不因为预期短而误判
    expect(isSuspiciousCache(45_000, 50_000)).toBe(false);
  });
});

describe('失败策略', () => {
  /** 一首歌连续失败，直到决定跳过或停止，返回经历的步骤 */
  const failSong = (s: FailureState, causes: FailureCause[]) => {
    const steps: string[] = [];
    for (const cause of causes) {
      const r = onFailure(s, { cause });
      steps.push(r.step);
      s = r.state;
      if (r.step !== 'refresh') break;
    }
    return { steps, state: s };
  };

  it('播放失败：先刷新链接重试一次，再失败就跳过', () => {
    expect(failSong(initialFailure(), ['playback', 'playback']).steps).toEqual(['refresh', 'skip']);
  });

  it('刷新时取链失败（音源和换源都不行）也跳过', () => {
    expect(failSong(initialFailure(), ['playback', 'url']).steps).toEqual(['refresh', 'skip']);
  });

  it('取链失败直接跳过：online.ts 已经试过音源和换源', () => {
    expect(onFailure(initialFailure(), { cause: 'url' }).step).toBe('skip');
  });

  it(`连续 ${MAX_CONSECUTIVE_FAILURES} 首失败后停止，计数清零`, () => {
    let s = initialFailure();
    const results: string[] = [];
    for (let song = 0; song < MAX_CONSECUTIVE_FAILURES; song++) {
      const r = failSong(s, ['playback', 'playback']);
      results.push(r.steps[r.steps.length - 1]!);
      s = r.state;
    }
    expect(results).toEqual(['skip', 'skip', 'stop']);
    expect(s).toEqual(initialFailure());
    expect(onFailure({ refreshed: true, consecutive: 2 }, { cause: 'playback' })).toMatchObject({ step: 'stop', why: 'too-many-failures' });
  });

  it('跳过后下一首重新有一次刷新机会', () => {
    const r = onFailure({ refreshed: true, consecutive: 0 }, { cause: 'playback' });
    expect(r).toEqual({ step: 'skip', state: { refreshed: false, consecutive: 1 } });
    expect(onFailure(r.state, { cause: 'playback' }).step).toBe('refresh');
  });

  it('"请求过多"立即停止，不刷新也不跳过', () => {
    expect(onFailure(initialFailure(), { cause: 'url', tooManyRequests: true })).toMatchObject({ step: 'stop', why: 'too-many-requests' });
    expect(onFailure(initialFailure(), { cause: 'playback', tooManyRequests: true }).step).toBe('stop');
  });

  it('正常出声后清零', () => {
    expect(onPlaying()).toEqual({ refreshed: false, consecutive: 0 });
  });
});

describe('会话恢复', () => {
  type Item = { id: string; name: string };
  const isItem = (x: unknown): x is Item =>
    !!x && typeof x === 'object' && typeof (x as Item).id === 'string' && typeof (x as Item).name === 'string';
  const items: Item[] = [
    { id: 'kw_1', name: '一' },
    { id: 'kw_2', name: '二' },
    { id: 'kw_3', name: '三' },
  ];
  const queue = serializeQueue('我喜欢', items);
  const state = (over: Partial<Parameters<typeof serializeState>[0]> = {}) =>
    serializeState({ id: 'kw_2', index: 1, mode: 'random', positionMs: 61_234.6, durationMs: 200_000, ...over });

  it('原样存回读出', () => {
    expect(parseSession(queue, state(), isItem)).toEqual({
      items,
      name: '我喜欢',
      index: 1,
      mode: 'random',
      positionMs: 61_235,
      durationMs: 200_000,
    });
  });

  it('index 错位时按 id 找回当前这首', () => {
    expect(parseSession(queue, state({ index: 0 }), isItem)).toMatchObject({ index: 1, positionMs: 61_235 });
  });

  it('当前这首已经不在队列里：停在原来的位置，进度归零', () => {
    expect(parseSession(queue, state({ id: 'kw_9', index: 2 }), isItem)).toMatchObject({ index: 2, positionMs: 0, durationMs: 0 });
    expect(parseSession(queue, state({ id: 'kw_9', index: 7 }), isItem)).toMatchObject({ index: 2, positionMs: 0 });
  });

  it('位置记录缺失或坏掉时从第一首开头开始', () => {
    for (const raw of [undefined, '', '{坏', '[]', JSON.stringify({ v: 99, id: 'kw_2' })]) {
      expect(parseSession(queue, raw, isItem)).toMatchObject({ index: 0, mode: 'list-loop', positionMs: 0 });
    }
  });

  it('不认识的模式按列表循环；进度不超过时长；负数、NaN 归零', () => {
    const raw = (o: object) => JSON.stringify({ v: 1, id: 'kw_2', index: 1, mode: 'shuffle', positionMs: 500_000, durationMs: 200_000, ...o });
    expect(parseSession(queue, raw({}), isItem)).toMatchObject({ mode: 'list-loop', positionMs: 200_000 });
    expect(parseSession(queue, raw({ positionMs: -5, durationMs: 'x' }), isItem)).toMatchObject({ positionMs: 0, durationMs: 0 });
  });

  it('队列坏掉、为空、版本不对时没有会话；坏掉的歌曲跳过', () => {
    for (const raw of [undefined, '', 'null', '{坏', serializeQueue('x', []), JSON.stringify({ v: 2, items })]) {
      expect(parseSession(raw, state(), isItem)).toBeNull();
    }
    const mixed = JSON.stringify({ v: 1, name: 'x', items: [null, 3, { id: 'kw_2', name: '二' }, { id: 5 }] });
    expect(parseSession(mixed, state(), isItem)).toMatchObject({ items: [{ id: 'kw_2' }], index: 0, positionMs: 61_235 });
  });
});
