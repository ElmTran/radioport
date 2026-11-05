/** 还没写完的平台先用这个占位。五个平台都完成后删除 */
import type { OnlineSource } from '../types/music';
import type { MusicProvider } from './types';

export function notImplementedProvider(source: OnlineSource, name: string): MusicProvider {
  const fail = async (): Promise<never> => {
    throw new Error(`${name}（${source}）还没实现`);
  };
  return {
    source,
    name,
    search: fail,
    getLyric: fail,
    getPic: fail,
    leaderboard: { getBoards: fail, getList: fail },
    songlist: { sorts: [], getTags: fail, getList: fail, getDetail: fail },
    hotSearch: fail,
    tipSearch: fail,
  };
}
