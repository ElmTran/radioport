/**
 * PRD F7：把解析好的 LX 数据写进歌单库。
 *
 * "我喜欢"（lx 的"我的收藏"）总是合并，不算冲突。其他歌单 id 已经存在时算冲突，由用户选覆盖或合并：
 * 覆盖用备份里的内容替换（名字也换），合并只添加没有的歌。
 */
import { LOVE_ID, type Library } from '../data/library';
import type { ImportedList, ImportResult } from './lx';

export type ConflictMode = 'replace' | 'merge';

/** 已经存在的歌单（不含"我喜欢"） */
export function findConflicts(r: ImportResult, lib: Pick<Library, 'playlists'>): ImportedList[] {
  const existing = new Set(lib.playlists().map((p) => p.id));
  return r.lists.filter((l) => l.id !== LOVE_ID && existing.has(l.id));
}

/** 写入，返回导入的歌单数和实际新增的歌曲数（覆盖时算备份里的全部） */
export function applyImport(lib: Library, r: ImportResult, mode: ConflictMode): { lists: number; songs: number } {
  const existing = new Set(lib.playlists().map((p) => p.id));
  let songs = 0;
  for (const l of r.lists) {
    if (!existing.has(l.id)) {
      lib.createPlaylist({ id: l.id, name: l.name, source: l.source, sourceListId: l.sourceListId });
      existing.add(l.id);
      songs += lib.addSongs(l.id, l.songs);
    } else if (l.id !== LOVE_ID && mode === 'replace') {
      lib.renamePlaylist(l.id, l.name);
      lib.replaceSongs(l.id, l.songs);
      songs += l.songs.length;
    } else {
      songs += lib.addSongs(l.id, l.songs);
    }
  }
  return { lists: r.lists.length, songs };
}
