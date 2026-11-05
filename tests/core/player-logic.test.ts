import { describe, expect, it } from '@jest/globals';

import {
  createQueue,
  insertNext,
  move,
  moveTo,
  nextIndex,
  onFailure,
  initialFailure,
  pickQuality,
  removeAt,
} from '@/core/player/logic';

describe('pickQuality（PRD §5 第 1 步）', () => {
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

describe('失败策略（PRD F4）', () => {
  it('先刷新，再换源，再跳过', () => {
    let s = initialFailure();
    const steps: string[] = [];
    for (let i = 0; i < 3; i++) {
      const r = onFailure(s, { allowFallback: true });
      steps.push(r.step);
      s = r.state;
    }
    expect(steps).toEqual(['refresh', 'fallback', 'skip']);
  });

  it('不允许换源或"请求过多"时跳过换源', () => {
    const s = onFailure(initialFailure(), { allowFallback: true }).state;
    expect(onFailure(s, { allowFallback: false }).step).toBe('skip');
    expect(onFailure(s, { allowFallback: true, tooManyRequests: true }).step).toBe('skip');
  });

  it('连续失败 3 首后停止', () => {
    let s = initialFailure();
    const results: string[] = [];
    for (let song = 0; song < 3; song++) {
      let r;
      do {
        r = onFailure(s, { allowFallback: false });
        s = r.state;
      } while (r.step === 'refresh');
      results.push(r.step);
    }
    expect(results).toEqual(['skip', 'skip', 'stop']);
  });
});
