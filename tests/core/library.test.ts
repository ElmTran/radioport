import { beforeEach, describe, expect, it } from '@jest/globals';

import { HISTORY_LIMIT, Library, LOVE_ID, migrate, MIGRATIONS, movedPlaylistOrder, type SongRecord } from '@/core/data/library';

import { memoryDriver } from '../support/node-sqlite';

const song = (id: string, name = `歌 ${id}`, singer = '歌手'): SongRecord => ({
  id,
  source: 'kw',
  name,
  singer,
  interval: '03:00',
  meta: { songId: id, albumName: '专辑', qualitys: [], _qualitys: {}, extra: { keep: true } },
});

let clock = 1000;
let lib: Library;

beforeEach(() => {
  clock = 1000;
  const db = memoryDriver();
  migrate(db);
  lib = new Library(db, () => clock++);
});

describe('迁移', () => {
  it('建库后有"我喜欢"，重复迁移不报错', () => {
    const db = memoryDriver();
    expect(migrate(db)).toBe(MIGRATIONS.length);
    expect(migrate(db)).toBe(MIGRATIONS.length);
    expect(new Library(db).playlists().map((p) => p.id)).toEqual([LOVE_ID]);
  });
});

describe('歌单', () => {
  it('新建、重命名、排序，我喜欢始终第一', () => {
    lib.createPlaylist({ id: 'a', name: 'A' });
    lib.createPlaylist({ id: 'b', name: 'B', source: 'wy', sourceListId: '42' });
    lib.renamePlaylist('a', '夜行');
    lib.reorderPlaylists(['b', LOVE_ID, 'a']);
    const ps = lib.playlists();
    expect(ps.map((p) => [p.id, p.name])).toEqual([
      [LOVE_ID, '我喜欢'],
      ['b', 'B'],
      ['a', '夜行'],
    ]);
    expect(ps[1]).toMatchObject({ source: 'wy', sourceListId: '42' });
  });

  it('不能删除我喜欢；删除歌单连带删除其中的关联', () => {
    expect(() => lib.deletePlaylist(LOVE_ID)).toThrow();
    lib.createPlaylist({ id: 'a', name: 'A' });
    lib.addSongs('a', [song('kw_1')]);
    lib.deletePlaylist('a');
    expect(lib.playlists().map((p) => p.id)).toEqual([LOVE_ID]);
    expect(lib.songs('a')).toEqual([]);
  });
});

describe('movedPlaylistOrder', () => {
  const ids = [LOVE_ID, 'a', 'b', 'c'];

  it('前后挪一位，结果不含"我喜欢"', () => {
    expect(movedPlaylistOrder(ids, 'b', -1)).toEqual(['b', 'a', 'c']);
    expect(movedPlaylistOrder(ids, 'b', 1)).toEqual(['a', 'c', 'b']);
  });

  it('到头了、不存在、或者是"我喜欢"时返回 null', () => {
    expect(movedPlaylistOrder(ids, 'a', -1)).toBeNull();
    expect(movedPlaylistOrder(ids, 'c', 1)).toBeNull();
    expect(movedPlaylistOrder(ids, 'x', 1)).toBeNull();
    expect(movedPlaylistOrder(ids, LOVE_ID, 1)).toBeNull();
  });
});

describe('歌曲', () => {
  it('meta 原样保存', () => {
    lib.addSongs(LOVE_ID, [song('kw_1')]);
    expect(lib.songs(LOVE_ID)[0]).toEqual(song('kw_1'));
  });

  it('同一列表 id 相同只保留一首（F6 去重）', () => {
    expect(lib.addSongs(LOVE_ID, [song('kw_1'), song('kw_1'), song('kw_2')])).toBe(2);
    expect(lib.addSongs(LOVE_ID, [song('kw_2'), song('kw_3')])).toBe(1);
    expect(lib.songs(LOVE_ID).map((s) => s.id)).toEqual(['kw_1', 'kw_2', 'kw_3']);
    expect(lib.playlists()[0]?.count).toBe(3);
  });

  it('hasSong 跟着添加和移除变化', () => {
    lib.addSongs(LOVE_ID, [song('kw_1')]);
    expect(lib.hasSong(LOVE_ID, 'kw_1')).toBe(true);
    expect(lib.hasSong(LOVE_ID, 'kw_2')).toBe(false);
    lib.removeSongs(LOVE_ID, ['kw_1']);
    expect(lib.hasSong(LOVE_ID, 'kw_1')).toBe(false);
  });

  it('插到最前面', () => {
    lib.addSongs(LOVE_ID, [song('kw_1'), song('kw_2')]);
    lib.addSongs(LOVE_ID, [song('kw_3'), song('kw_4')], 'start');
    expect(lib.songs(LOVE_ID).map((s) => s.id)).toEqual(['kw_3', 'kw_4', 'kw_1', 'kw_2']);
  });

  it('移除、移动到其他歌单、拖拽排序', () => {
    lib.createPlaylist({ id: 'a', name: 'A' });
    lib.addSongs(LOVE_ID, [song('kw_1'), song('kw_2'), song('kw_3')]);
    lib.removeSongs(LOVE_ID, ['kw_2']);
    expect(lib.songs(LOVE_ID).map((s) => s.id)).toEqual(['kw_1', 'kw_3']);

    lib.moveSongs(LOVE_ID, 'a', ['kw_3']);
    expect(lib.songs(LOVE_ID).map((s) => s.id)).toEqual(['kw_1']);
    expect(lib.songs('a').map((s) => s.id)).toEqual(['kw_3']);

    lib.addSongs('a', [song('kw_4'), song('kw_5')]);
    lib.reorderSongs('a', ['kw_5', 'kw_3', 'kw_4']);
    expect(lib.songs('a').map((s) => s.id)).toEqual(['kw_5', 'kw_3', 'kw_4']);
  });

  it('列表内搜索：歌名或歌手，转义通配符', () => {
    lib.addSongs(LOVE_ID, [song('kw_1', '富士山下', '陈奕迅'), song('kw_2', '山丘', '李宗盛'), song('kw_3', '100%', 'x')]);
    expect(lib.searchIn(LOVE_ID, '山').map((s) => s.id)).toEqual(['kw_1', 'kw_2']);
    expect(lib.searchIn(LOVE_ID, '陈奕').map((s) => s.id)).toEqual(['kw_1']);
    expect(lib.searchIn(LOVE_ID, '%').map((s) => s.id)).toEqual(['kw_3']);
  });

  it('换源：各个歌单里原位替换，已经有新版本的歌单只删旧的', () => {
    lib.createPlaylist({ id: 'a', name: 'A' });
    lib.createPlaylist({ id: 'b', name: 'B' });
    lib.addSongs(LOVE_ID, [song('kw_1'), song('kw_2'), song('kw_3')]);
    lib.addSongs('a', [song('wy_9'), song('kw_2')]);
    lib.addSongs('b', [song('kw_1')]);
    const next = { ...song('wy_9', '新版本'), source: 'wy' };

    expect(lib.swapSong('kw_2', next)).toEqual([LOVE_ID, 'a']);
    expect(lib.songs(LOVE_ID).map((s) => s.id)).toEqual(['kw_1', 'wy_9', 'kw_3']);
    expect(lib.songs(LOVE_ID)[1]).toEqual(next);
    expect(lib.songs('a').map((s) => s.id)).toEqual(['wy_9']);
    expect(lib.songs('b').map((s) => s.id)).toEqual(['kw_1']);
    expect(lib.swapSong('kw_404', next)).toEqual([]);
    expect(lib.swapSong('wy_9', next)).toEqual([]);
  });

  it('换源：最近播放里也换，位置不变', () => {
    lib.recordPlay(song('kw_1'));
    lib.recordPlay(song('kw_2'));
    lib.recordPlay(song('kw_3'));
    lib.swapSong('kw_2', song('wy_2'));
    expect(lib.history().map((s) => s.id)).toEqual(['kw_3', 'wy_2', 'kw_1']);
    // 新版本已经在最近播放里：只删掉旧的
    lib.swapSong('kw_1', song('kw_3'));
    expect(lib.history().map((s) => s.id)).toEqual(['kw_3', 'wy_2']);
  });

  it('重新拉取在线歌单时整体替换', () => {
    lib.createPlaylist({ id: 'a', name: 'A', source: 'wy', sourceListId: '1' });
    lib.addSongs('a', [song('kw_1'), song('kw_2')]);
    lib.replaceSongs('a', [song('kw_3')]);
    expect(lib.songs('a').map((s) => s.id)).toEqual(['kw_3']);
  });
});

describe('歌单卡片用的轻量查询', () => {
  it('前几首和每首的时长，按歌单顺序；不影响其他歌单', () => {
    lib.addSongs(LOVE_ID, [song('1'), { ...song('2'), interval: null }, { ...song('3'), interval: '04:10' }]);
    lib.createPlaylist({ id: 'x', name: 'X' });
    lib.addSongs('x', [song('9')]);
    lib.reorderSongs(LOVE_ID, ['3', '1', '2']);
    expect(lib.songsPreview(LOVE_ID, 2).map((s) => s.id)).toEqual(['3', '1']);
    expect(lib.intervals(LOVE_ID)).toEqual(['04:10', '03:00', null]);
    expect(lib.intervals('不存在')).toEqual([]);
  });
});

describe('最近播放', () => {
  it('按时间倒序，重复播放只更新时间', () => {
    lib.recordPlay(song('kw_1'));
    lib.recordPlay(song('kw_2'));
    lib.recordPlay(song('kw_1'));
    expect(lib.history().map((s) => s.id)).toEqual(['kw_1', 'kw_2']);
  });

  it('可以删掉其中几首，不影响歌单', () => {
    lib.recordPlay(song('kw_1'));
    lib.recordPlay(song('kw_2'));
    lib.addSongs(LOVE_ID, [song('kw_1')]);
    lib.removeHistory(['kw_1']);
    expect(lib.history().map((s) => s.id)).toEqual(['kw_2']);
    expect(lib.songs(LOVE_ID).map((s) => s.id)).toEqual(['kw_1']);
  });

  it(`只保留最近 ${HISTORY_LIMIT} 首`, () => {
    for (let i = 0; i < HISTORY_LIMIT + 5; i++) lib.recordPlay(song(`kw_${i}`));
    const h = lib.history(1000);
    expect(h).toHaveLength(HISTORY_LIMIT);
    expect(h[0]?.id).toBe(`kw_${HISTORY_LIMIT + 4}`);
  });
});

describe('缓存', () => {
  it('过期后取不到', () => {
    lib.cacheSet('url', 'kw_1_320k', 'https://a', 10);
    expect(lib.cacheGet('url', 'kw_1_320k')).toBe('https://a');
    clock += 100;
    expect(lib.cacheGet('url', 'kw_1_320k')).toBeUndefined();
  });

  it('按类别清理', () => {
    lib.cacheSet('url', 'a', '1');
    lib.cacheSet('lyric', 'a', '2');
    lib.cacheClear('url');
    expect(lib.cacheGet('url', 'a')).toBeUndefined();
    expect(lib.cacheGet('lyric', 'a')).toBe('2');
  });
});
