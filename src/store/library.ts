/**
 * 歌单库（SQLite）在界面上的读写。读是同步的（expo-sqlite 同步 API），
 * 写完调用 bump()，订阅了对应版本号的组件重新读一次。
 *
 * 歌单和最近播放各有一个版本号：每次切歌都会写最近播放，不能因此让打开着的大歌单整个重新读一遍。
 */
import { useMemo } from 'react';
import { create } from 'zustand';

import { LOVE_ID, type Library, type Playlist } from '@/core/data/library';
import type { MusicInfo, MusicInfoOnline, OnlineSource } from '@/core/types/music';

import { library } from './services';
import { remember } from './songs';

type Part = 'playlists' | 'history';

const useVersion = create<Record<Part, number> & { bump(part: Part): void }>((set) => ({
  playlists: 0,
  history: 0,
  bump: (part) => set((s) => ({ [part]: s[part] + 1 })),
}));

/** 写歌单库，写完通知读这一部分的界面刷新 */
function mutate<T>(part: Part, fn: (lib: Library) => T): T {
  const out = fn(library());
  useVersion.getState().bump(part);
  return out;
}

const asSongs = (list: unknown[]): MusicInfo[] => remember(list as MusicInfo[]);

export function usePlaylists(): Playlist[] {
  const v = useVersion((s) => s.playlists);
  return useMemo(() => (void v, library().playlists()), [v]);
}

export function usePlaylistSongs(id: string | null): MusicInfo[] {
  const v = useVersion((s) => s.playlists);
  return useMemo(() => (void v, id ? asSongs(library().songs(id)) : []), [v, id]);
}

export function useHistory(limit: number): MusicInfo[] {
  const v = useVersion((s) => s.history);
  return useMemo(() => (void v, asSongs(library().history(limit))), [v, limit]);
}

export type PlaylistSummary = { cover: MusicInfo[]; minutes: number };

/** 歌单卡片要的：前几首（挑封面）和总时长 */
export function usePlaylistSummary(id: string): PlaylistSummary {
  const v = useVersion((s) => s.playlists);
  return useMemo(() => {
    void v;
    const lib = library();
    const seconds = lib.intervals(id).reduce((t, iv) => t + intervalSeconds(iv), 0);
    return { cover: asSongs(lib.songsPreview(id, 8)), minutes: Math.round(seconds / 60) };
  }, [v, id]);
}

/** mm:ss 或 h:mm:ss → 秒；'--/--'、空值算 0 */
export function intervalSeconds(iv: string | null | undefined): number {
  if (!iv) return 0;
  let total = 0;
  for (const part of iv.split(':')) {
    const n = parseInt(part, 10);
    if (Number.isNaN(n)) return 0;
    total = total * 60 + n;
  }
  return total;
}

// ---------------------------------------------------------------- 操作

export function recordPlay(song: MusicInfo): void {
  mutate('history', (lib) => lib.recordPlay(song));
}

/** 返回实际新增的数量（已经在歌单里的不会重复添加） */
export function addToPlaylist(playlistId: string, songs: MusicInfo[]): number {
  return mutate('playlists', (lib) => lib.addSongs(playlistId, songs));
}

export function removeFromPlaylist(playlistId: string, songIds: string[]): void {
  mutate('playlists', (lib) => lib.removeSongs(playlistId, songIds));
}

export const isLove = (playlistId: string): boolean => playlistId === LOVE_ID;

/** 这首歌在不在"我喜欢"里 */
export function useIsLoved(songId: string | undefined): boolean {
  const v = useVersion((s) => s.playlists);
  return useMemo(() => (void v, songId ? library().hasSong(LOVE_ID, songId) : false), [v, songId]);
}

/** 喜欢 / 取消喜欢。返回操作之后的状态 */
export function toggleLove(song: MusicInfo): boolean {
  return mutate('playlists', (lib) => {
    if (lib.hasSong(LOVE_ID, song.id)) {
      lib.removeSongs(LOVE_ID, [song.id]);
      return false;
    }
    lib.addSongs(LOVE_ID, [song]);
    return true;
  });
}

/**
 * 收藏在线歌单（PRD F6：保存为本地副本）。同一个歌单再收藏一次就是重新拉取，整体替换。
 * 返回 'created' 或 'updated'。
 */
export function saveOnlineList(source: OnlineSource, sourceListId: string, name: string, songs: MusicInfoOnline[]): 'created' | 'updated' {
  return mutate('playlists', (lib) => {
    const existing = lib.playlists().find((p) => p.source === source && p.sourceListId === sourceListId);
    if (existing) {
      lib.replaceSongs(existing.id, songs);
      return 'updated';
    }
    const id = `online_${source}_${sourceListId.replace(/[^\w-]/g, '_').slice(0, 64)}_${Date.now().toString(36)}`;
    lib.createPlaylist({ id, name, source, sourceListId });
    lib.addSongs(id, songs);
    return 'created';
  });
}
