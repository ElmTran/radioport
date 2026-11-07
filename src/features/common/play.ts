/**
 * 在列表里点歌（或“播放全部”）：从这首开始放这个列表，并打开播放页（2026-11-07 用户决定）。
 * 卡片背面的“播放”不走这里：那是浏览时顺手放，留在当前页。
 */
import type { MusicInfo } from '@/core/types/music';
import { expandPlayer } from '@/features/shell/state';
import { usePlayer } from '@/store/player';
import { useTheme } from '@/ui/theme';

export function usePlayFromList(): (songs: MusicInfo[], index: number, name: string) => void {
  const { reducedMotion } = useTheme();
  const playList = usePlayer((s) => s.playList);
  return (songs, index, name) => {
    playList(songs, index, name);
    expandPlayer(reducedMotion);
  };
}
