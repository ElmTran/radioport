import { gunzipSync, gzipSync } from 'node:zlib';

import { describe, expect, it, beforeAll } from '@jest/globals';

import { fixQuality, filterMusicList, ImportError, importLxData, parseFile, summarize, type LxMusicInfo } from '@/core/import/lx';
import { setPlatform, type Platform } from '@/core/platform';

const song = (id: string, extra: Partial<LxMusicInfo> = {}): LxMusicInfo => ({
  id,
  name: `歌 ${id}`,
  singer: '歌手',
  source: 'kw',
  interval: '03:00',
  meta: { songId: id, albumName: '', qualitys: [{ type: '128k' }], _qualitys: { '128k': true } },
  ...extra,
});

beforeAll(() => {
  // 只用到 zip.gunzip，其余能力在这个测试里不会被调用
  setPlatform({ zip: { gunzip: (b: Uint8Array) => new Uint8Array(gunzipSync(b)) } } as unknown as Platform);
});

describe('parseFile', () => {
  const payload = { type: 'playList_v2', data: [] };

  it('.lxmc 先 gunzip', () => {
    const bytes = new Uint8Array(gzipSync(JSON.stringify(payload)));
    expect(parseFile(bytes, 'lx_list.lxmc')).toEqual(payload);
  });

  it('.json 直接解析', () => {
    expect(parseFile(new TextEncoder().encode(JSON.stringify(payload)), 'a.json')).toEqual(payload);
  });

  it('兼容被序列化两次的数据（lx PC v1.14.0）', () => {
    const twice = JSON.stringify(JSON.stringify(payload));
    expect(parseFile(new TextEncoder().encode(twice), 'a.json')).toEqual(payload);
  });
});

describe('importLxData', () => {
  it('playList_v2：列表在 data 字段；love 合并进我喜欢，default 变成普通歌单', () => {
    const r = importLxData({
      type: 'playList_v2',
      data: [
        { id: 'default', name: '试听列表', list: [song('kw_1')] },
        { id: 'love', name: '我的收藏', list: [song('kw_2'), song('kw_3')] },
        { id: 'userlist_1', name: '夜行', list: [song('kw_4')], source: 'wy', sourceListId: '123' },
      ],
    });
    expect(r.lists.map((l) => [l.id, l.name, l.songs.length])).toEqual([
      ['lx_default', '试听列表', 1],
      ['love', '我喜欢', 2],
      ['userlist_1', '夜行', 1],
    ]);
    expect(r.lists[2]).toMatchObject({ source: 'wy', sourceListId: '123' });
    expect(summarize(r)).toEqual({ lists: 3, songs: 4 });
  });

  it('allData_v2：列表在 playList 字段，设置不导入', () => {
    const r = importLxData({ type: 'allData_v2', setting: { foo: 1 }, playList: [{ id: 'love', name: 'x', list: [] }] });
    expect(r.type).toBe('allData_v2');
    expect(r.lists).toHaveLength(1);
  });

  it('playListPart_v2：单个列表在 data 字段', () => {
    const r = importLxData({ type: 'playListPart_v2', data: { id: 'u1', name: '一个', list: [song('tx_1')] } });
    expect(r.lists).toHaveLength(1);
    expect(r.lists[0]?.songs[0]?.id).toBe('tx_1');
  });

  it('旧版格式给出明确提示', () => {
    expect(() => importLxData({ type: 'playList', data: [] })).toThrow(/旧版/);
  });

  it('不是 lx 文件时报错', () => {
    expect(() => importLxData({ foo: 1 })).toThrow(ImportError);
    expect(() => importLxData({ type: 'unknown' })).toThrow(/不支持/);
  });
});

describe('filterMusicList（与 lx 一致）', () => {
  it('去掉无 id、无名字和重复的歌，singer 为空补空串', () => {
    const list = [song('a'), song('a'), song(''), { ...song('b'), name: '' }, { ...song('c'), singer: null as unknown as string }];
    const out = filterMusicList(list);
    expect(out.map((s) => s.id)).toEqual(['a', 'c']);
    expect(out[1]?.singer).toBe('');
  });
});

describe('fixQuality（与 lx 一致）', () => {
  it('flac32bit 改名为 flac24bit', () => {
    const m = song('a', {
      meta: { songId: 'a', qualitys: [{ type: '128k' }, { type: 'flac32bit' }], _qualitys: { '128k': true, flac32bit: { size: '50M' } } },
    });
    const f = fixQuality(m);
    expect(f.meta._qualitys).toEqual({ '128k': true, flac24bit: { size: '50M' } });
    expect(f.meta.qualitys?.map((q) => q.type)).toEqual(['128k', 'flac24bit']);
    // 不修改入参
    expect(m.meta._qualitys?.flac32bit).toBeDefined();
  });

  it('已有 flac24bit 时不动', () => {
    const m = song('a', { meta: { _qualitys: { flac24bit: 1, flac32bit: 2 }, qualitys: [] } });
    expect(fixQuality(m)).toBe(m);
  });
});
