/**
 * 歌曲表：界面按 id 认歌（队列、面板、正在播放的标记都只存 id）。
 * 从曲库 SDK 或歌单库拿到的歌，显示之前先 remember，之后用 getSong(id) 取。
 *
 * 封面：多数平台的列表不带封面，播放时才去取（PRD §5），取到的存在 useCovers 里，
 * 这样列表里同一首歌的封面也跟着出现。
 */
import { create } from 'zustand';

import { QUALITIES, type MusicInfo, type Quality } from '@/core/types/music';

const byId = new Map<string, MusicInfo>();

export function remember<T extends MusicInfo>(list: T[]): T[] {
  for (const s of list) byId.set(s.id, s);
  return list;
}

export function getSong(id: string | undefined): MusicInfo | undefined {
  return id === undefined ? undefined : byId.get(id);
}

/** 从存储读回来的歌曲（恢复的播放队列）先粗查一下形状，坏的丢掉 */
export function isMusicInfo(x: unknown): x is MusicInfo {
  if (!x || typeof x !== 'object') return false;
  const s = x as Record<string, unknown>;
  return (
    typeof s.id === 'string' &&
    typeof s.name === 'string' &&
    typeof s.singer === 'string' &&
    typeof s.source === 'string' &&
    !!s.meta &&
    typeof s.meta === 'object'
  );
}

type Covers = { urls: Record<string, string>; put(id: string, url: string): void };

export const useCovers = create<Covers>((set) => ({
  urls: {},
  put: (id, url) => set((s) => (s.urls[id] === url ? s : { urls: { ...s.urls, [id]: url } })),
}));

export const coverOf = (song: MusicInfo, fetched?: string): string | null => song.meta.picUrl || fetched || null;

/** 歌曲自带的封面，或者播放时补到的封面 */
export function useCoverUrl(song: MusicInfo | null | undefined): string | null {
  const fetched = useCovers((s) => (song ? s.urls[song.id] : undefined));
  return song ? coverOf(song, fetched) : null;
}

export const albumOf = (song: MusicInfo): string => song.meta.albumName || '';

/** 歌曲有的最高音质。本地歌曲没有音质信息 */
export function bestQuality(song: MusicInfo): Quality | null {
  if (song.source === 'local') return null;
  for (let i = QUALITIES.length - 1; i >= 0; i--) {
    const q = QUALITIES[i] as Quality;
    if (song.meta._qualitys[q]) return q;
  }
  return null;
}
