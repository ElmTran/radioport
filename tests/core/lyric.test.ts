import { describe, expect, it } from '@jest/globals';

import { buildLyric, lineAt, parseLrc, parseTimeTag, parseWords, wordProgress } from '@/core/lyric/parse';

describe('parseTimeTag', () => {
  it('各种精度', () => {
    expect(parseTimeTag('01:02.345')).toBe(62345);
    expect(parseTimeTag('01:02.34')).toBe(62340);
    expect(parseTimeTag('01:02.5')).toBe(62500);
    expect(parseTimeTag('01:02')).toBe(62000);
    expect(parseTimeTag('1:02:03')).toBe(3723000);
    expect(parseTimeTag('01:02:345')).toBe(62345);
  });

  it('非法时返回 null', () => {
    expect(parseTimeTag('ti:abc')).toBeNull();
  });
});

describe('parseLrc', () => {
  it('跳过元信息和空行，多时间标签展开，按时间排序', () => {
    const lrc = '[ti:夜曲]\n[ar:周杰伦]\n[00:10.00][00:30.00]副歌\n[00:05.00]第一句\n[00:20.00]\n';
    expect(parseLrc(lrc)).toEqual([
      { time: 5000, text: '第一句' },
      { time: 10000, text: '副歌' },
      { time: 30000, text: '副歌' },
    ]);
  });

  it('支持 offset（正值表示提前）', () => {
    expect(parseLrc('[offset:500]\n[00:10.00]a')).toEqual([{ time: 9500, text: 'a' }]);
  });

  it('兼容 \\r\\n', () => {
    expect(parseLrc('[00:01.00]a\r\n[00:02.00]b')).toHaveLength(2);
  });
});

describe('parseWords', () => {
  it('解析 lxlyric 的逐字片段', () => {
    expect(parseWords('<0,320>雨<320,280>落<600,410>在 ')).toEqual([
      { start: 0, duration: 320, text: '雨' },
      { start: 320, duration: 280, text: '落' },
      { start: 600, duration: 410, text: '在 ' },
    ]);
  });
});

describe('buildLyric', () => {
  const input = {
    lyric: '[00:01.00]雨落在霓虹的背面\n[00:06.20]我把频率调回那一天',
    tlyric: '[00:01.00]Rain falls behind the neon\n[00:06.21]I tune the dial back',
    lxlyric: '[00:01.000]<0,300>雨<300,300>落\n[00:06.200]<0,500>我',
  };

  it('翻译按时间对齐，允许小误差', () => {
    const lines = buildLyric(input);
    expect(lines.map((l) => l.translation)).toEqual(['Rain falls behind the neon', 'I tune the dial back']);
  });

  it('逐字数据挂到对应行', () => {
    const lines = buildLyric(input);
    expect(lines[0]?.words?.map((w) => w.text)).toEqual(['雨', '落']);
    expect(lines[1]?.words).toHaveLength(1);
  });

  it('对不上的翻译丢掉，不错位', () => {
    const lines = buildLyric({ lyric: input.lyric, tlyric: '[00:03.00]孤立的一行' });
    expect(lines.every((l) => !l.translation)).toBe(true);
  });

  it('没有原文时返回空', () => {
    expect(buildLyric({ lyric: '' })).toEqual([]);
  });
});

describe('lineAt', () => {
  const times = [1000, 5000, 9000];
  it('找到 time 之前最后一行', () => {
    expect(lineAt(times, 0)).toBe(-1);
    expect(lineAt(times, 1000)).toBe(0);
    expect(lineAt(times, 4999)).toBe(0);
    expect(lineAt(times, 5000)).toBe(1);
    expect(lineAt(times, 99999)).toBe(2);
    expect(lineAt([], 100)).toBe(-1);
  });
});

describe('wordProgress', () => {
  it('有逐字数据时按字的时间', () => {
    const line = { time: 1000, text: '雨落', words: [{ start: 0, duration: 300, text: '雨' }, { start: 300, duration: 300, text: '落' }] };
    expect(wordProgress(line, 5000, 0, 1150)).toBeCloseTo(0.5);
    expect(wordProgress(line, 5000, 1, 1150)).toBe(0);
    expect(wordProgress(line, 5000, 1, 2000)).toBe(1);
  });

  it('没有逐字数据时按行时长均分', () => {
    const line = { time: 0, text: '一二三四' };
    expect(wordProgress(line, 4000, 0, 500)).toBeCloseTo(0.5);
    expect(wordProgress(line, 4000, 3, 3500)).toBeCloseTo(0.5);
  });
});
