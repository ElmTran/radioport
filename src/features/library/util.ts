import type { MusicInfo } from '@/core/types/music';
import { coverOf, useCovers } from '@/store/songs';
import { seedHash } from '@/ui/components';

/** 空歌单从最近播放的前几首里挑封面 */
export const EMPTY_COVER_FROM = 6;

/**
 * 歌单封面：在前几首里挑一首有封面的。按歌单 id 固定起点，同一个歌单每次挑到的一样；
 * 都没有封面时返回 null，由 Cover 用歌单名生成渐变。
 */
export function usePlaylistCover(playlistId: string, songs: MusicInfo[]): string | null {
  const fetched = useCovers((s) => s.urls);
  if (!songs.length) return null;
  const start = seedHash(playlistId) % songs.length;
  for (let i = 0; i < songs.length; i++) {
    const s = songs[(start + i) % songs.length] as MusicInfo;
    const uri = coverOf(s, fetched[s.id]);
    if (uri) return uri;
  }
  return null;
}
