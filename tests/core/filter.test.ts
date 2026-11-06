import { describe, expect, it } from '@jest/globals';

import { filterSongs } from '@/core/music/filter';
import type { MusicInfo } from '@/core/types/music';

const song = (id: string, name: string, singer: string, albumName = ''): MusicInfo => ({ id, name, singer, source: 'wy', interval: null, meta: { albumName } }) as unknown as MusicInfo;

const songs = [song('1', '晴天', '周杰伦', '叶惠美'), song('2', 'Blue Sky', 'ABC'), song('3', '雨天', '孙燕姿', '晴天专辑')];
const ids = (k: string) => filterSongs(songs, k).map((s) => s.id);

describe('filterSongs', () => {
  it('空关键词返回原列表', () => {
    expect(filterSongs(songs, '')).toBe(songs);
    expect(filterSongs(songs, '   ')).toBe(songs);
  });

  it('匹配歌名、歌手、专辑', () => {
    expect(ids('周杰伦')).toEqual(['1']);
    expect(ids('叶惠美')).toEqual(['1']);
    expect(ids('晴天')).toEqual(['1', '3']);
  });

  it('不分大小写', () => {
    expect(ids('blue')).toEqual(['2']);
    expect(ids('abc')).toEqual(['2']);
  });

  it('多个词都要匹配', () => {
    expect(ids('晴天 周杰伦')).toEqual(['1']);
    expect(ids('晴天 ABC')).toEqual([]);
  });

  it('关键词里的特殊字符按字面匹配', () => {
    expect(ids('.*')).toEqual([]);
  });
});
