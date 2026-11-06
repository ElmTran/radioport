import { beforeEach, describe, expect, it } from '@jest/globals';

import { Library, LOVE_ID, migrate } from '@/core/data/library';
import { applyImport, findConflicts } from '@/core/import/apply';
import type { ImportedList, ImportResult, LxMusicInfo } from '@/core/import/lx';

import { memoryDriver } from '../support/node-sqlite';

const song = (id: string): LxMusicInfo => ({ id, name: `歌 ${id}`, singer: '歌手', source: 'kw', interval: '03:00', meta: { qualitys: [] } });
const list = (id: string, songIds: string[], name = `歌单 ${id}`, extra: Partial<ImportedList> = {}): ImportedList => ({ id, name, songs: songIds.map(song), lxId: id, ...extra });
const result = (...lists: ImportedList[]): ImportResult => ({ type: 'playList_v2', lists });
const ids = (lib: Library, id: string) => lib.songs(id).map((s) => s.id);

let lib: Library;

beforeEach(() => {
  const db = memoryDriver();
  migrate(db);
  lib = new Library(db);
});

describe('findConflicts', () => {
  it('只算已经存在的歌单，"我喜欢"不算', () => {
    lib.createPlaylist({ id: 'a', name: 'A' });
    const r = result(list(LOVE_ID, ['1']), list('a', ['2']), list('b', ['3']));
    expect(findConflicts(r, lib).map((l) => l.id)).toEqual(['a']);
  });
});

describe('applyImport', () => {
  it('新歌单直接建，保留来源信息', () => {
    const out = applyImport(lib, result(list('a', ['1', '2'], '夜行', { source: 'wy', sourceListId: '99' })), 'merge');
    expect(out).toEqual({ lists: 1, songs: 2 });
    const a = lib.playlists().find((p) => p.id === 'a');
    expect(a).toMatchObject({ name: '夜行', source: 'wy', sourceListId: '99', count: 2 });
  });

  it('"我喜欢"总是合并，覆盖模式也不会清掉原有的歌', () => {
    lib.addSongs(LOVE_ID, [song('old')]);
    applyImport(lib, result(list(LOVE_ID, ['1'], '我喜欢')), 'replace');
    expect(ids(lib, LOVE_ID)).toEqual(['old', '1']);
  });

  it('合并：只添加没有的歌，名字不变', () => {
    lib.createPlaylist({ id: 'a', name: '原来的名字' });
    lib.addSongs('a', [song('1')]);
    const out = applyImport(lib, result(list('a', ['1', '2'], '备份里的名字')), 'merge');
    expect(out.songs).toBe(1);
    expect(ids(lib, 'a')).toEqual(['1', '2']);
    expect(lib.playlists().find((p) => p.id === 'a')?.name).toBe('原来的名字');
  });

  it('覆盖：内容和名字都换成备份里的', () => {
    lib.createPlaylist({ id: 'a', name: '原来的名字' });
    lib.addSongs('a', [song('old')]);
    const out = applyImport(lib, result(list('a', ['1', '2'], '备份里的名字')), 'replace');
    expect(out.songs).toBe(2);
    expect(ids(lib, 'a')).toEqual(['1', '2']);
    expect(lib.playlists().find((p) => p.id === 'a')?.name).toBe('备份里的名字');
  });

  it('备份里的空歌单也会建出来', () => {
    expect(applyImport(lib, result(list('a', [])), 'merge')).toEqual({ lists: 1, songs: 0 });
    expect(lib.playlists().some((p) => p.id === 'a')).toBe(true);
  });

  it('同一份备份合并两次，歌曲数不变', () => {
    const r = result(list(LOVE_ID, ['1']), list('a', ['2', '3']));
    applyImport(lib, r, 'merge');
    expect(applyImport(lib, r, 'merge').songs).toBe(0);
    expect(ids(lib, 'a')).toEqual(['2', '3']);
  });
});
