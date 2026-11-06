/**
 * PRD F6 列表内搜索：按歌名、歌手、专辑过滤，不分大小写。多个词用空格隔开时都要匹配。
 */
import type { MusicInfo } from '../types/music';

export function filterSongs(songs: MusicInfo[], keyword: string): MusicInfo[] {
  const words = keyword.trim().toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return songs;
  return songs.filter((s) => {
    const text = `${s.name} ${s.singer} ${s.meta.albumName ?? ''}`.toLowerCase();
    return words.every((w) => text.includes(w));
  });
}
