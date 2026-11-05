/**
 * 列表里逐个补封面：多数平台的搜索结果和榜单不带封面，以前只在播放时取，
 * 列表行大多是渐变兜底。这里在行第一次出现时排队去取（只走当前平台，不换源），
 * 取到的写进 useCovers，播放页、mini 条也跟着用上。
 *
 * - 同时最多 3 个请求，滚得快时后排的先等着
 * - 同一首只取一次；取不到也记下，不反复请求
 * - 结果在 SQLite 的 pic 缓存里（OnlineMusic.getPic 负责），下次打开直接命中
 */
import type { MusicInfo } from '@/core/types/music';
import { isOnline } from '@/core/types/music';

import { onlineMusic } from './services';
import { useCovers } from './songs';

const MAX_CONCURRENT = 3;

const tried = new Set<string>();
const queue: MusicInfo[] = [];
let running = 0;

function pump(): void {
  while (running < MAX_CONCURRENT && queue.length) {
    const song = queue.shift()!;
    if (!isOnline(song)) continue;
    running++;
    onlineMusic()
      .getPic(song, { noFallback: true })
      .then(
        (r) => useCovers.getState().put(song.id, r.url),
        () => {},
      )
      .finally(() => {
        running--;
        pump();
      });
  }
}

/** 这首歌没有封面时排队去取。可以重复调用 */
export function requestCover(song: MusicInfo): void {
  if (song.meta.picUrl || tried.has(song.id)) return;
  if (useCovers.getState().urls[song.id]) return;
  tried.add(song.id);
  queue.push(song);
  pump();
}
