/**
 * 排行榜卡片的封面：平台的榜单列表接口不给图（lx 里也一样），
 * 这里拉榜单第一页，用榜首几首里第一首有封面的歌当封面；榜首也没有封面时再按单曲去取。
 *
 * 结果存在 SQLite 的 cache 表里（kind = 'board-pic'），一天内不重复请求；
 * 同时最多 2 个榜单在拉，免得发现页一打开就并发十几个请求。
 */
import { useEffect } from 'react';
import { create } from 'zustand';

import type { Board } from '@/core/sdk/types';
import type { MusicInfoOnline, OnlineSource } from '@/core/types/music';

import { library, onlineMusic, sdk } from './services';

const DAY = 24 * 60 * 60 * 1000;
const MAX_CONCURRENT = 2;
/** 榜首几首里找封面 */
const LOOK_AT = 5;

type BoardPics = { urls: Record<string, string>; put(key: string, url: string): void };

const useBoardPics = create<BoardPics>((set) => ({
  urls: {},
  put: (key, url) => set((s) => ({ urls: { ...s.urls, [key]: url } })),
}));

const tried = new Set<string>();
const queue: (() => Promise<void>)[] = [];
let running = 0;

function pump(): void {
  while (running < MAX_CONCURRENT && queue.length) {
    const job = queue.shift()!;
    running++;
    job()
      .catch(() => {})
      .finally(() => {
        running--;
        pump();
      });
  }
}

async function findCover(source: OnlineSource, board: Board): Promise<string | null> {
  const page = await sdk(source).leaderboard.getList(board.bangid, 1);
  const top = page.list.slice(0, LOOK_AT) as MusicInfoOnline[];
  const own = top.find((s) => s.meta.picUrl)?.meta.picUrl;
  if (own) return own;
  for (const song of top) {
    try {
      return (await onlineMusic().getPic(song, { noFallback: true })).url;
    } catch {
      // 这首没有，试下一首
    }
  }
  return null;
}

/** 榜单封面。还没取到（或取不到）时是 null */
export function useBoardCover(source: OnlineSource, board: Board): string | null {
  const key = `${source}_${board.id}`;
  const url = useBoardPics((s) => s.urls[key] ?? null);

  useEffect(() => {
    if (url || tried.has(key)) return;
    tried.add(key);
    const cached = library().cacheGet('board-pic', key);
    if (cached) {
      useBoardPics.getState().put(key, cached);
      return;
    }
    queue.push(async () => {
      const found = await findCover(source, board);
      if (!found) return;
      library().cacheSet('board-pic', key, found, DAY);
      useBoardPics.getState().put(key, found);
    });
    pump();
  }, [key, url, source, board]);

  return url;
}
