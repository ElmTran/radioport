/** 网易云音乐。行为参考 lx wy/，由 tests/sdk/replay.test.ts 差分 */
import { BadResponseError, requestJson, retry } from '../http';
import type { MusicPage, MusicProvider } from '../types';
import { expectSource, formatPlayTime, formatSingerName, toMusicInfo, type RawSong } from '../util';
import { weapi } from './crypto';
import * as leaderboard from './leaderboard';
import { getLyric } from './lyric';
import * as songlist from './songlist';
import { eapiRequest, joinSingers, parseQualities, sizeFromSong, UA } from './util';

const SEARCH_LIMIT = 20;

function parseSearchSong(raw: any): RawSong {
  const item = raw.baseInfo;
  return {
    singer: joinSingers(item.ar),
    name: item.name,
    albumName: item.al.name,
    albumId: item.al.id,
    source: 'wy',
    interval: formatPlayTime(item.dt / 1000),
    songmid: item.id,
    img: item.al.picUrl,
    ...parseQualities(item, item.privilege, sizeFromSong),
  };
}

async function search(keyword: string, page: number, pageSize = SEARCH_LIMIT): Promise<MusicPage> {
  // 接口每页最多返回 20 首，偏移量也要按实际页长算，否则翻页会漏歌。
  const limit = Math.min(pageSize, SEARCH_LIMIT);
  const body = await retry(async () => {
    const { body } = await eapiRequest('/api/search/song/page', {
      keyword,
      needCorrect: '1',
      channel: 'typing',
      offset: limit * (page - 1),
      scene: 'normal',
      total: page === 1,
      limit,
    });
    if (!body || body.code !== 200) throw new BadResponseError('搜索失败');
    return body;
  });
  const raw: any[] = body.data.resources || [];
  return {
    list: raw.map((item) => toMusicInfo(parseSearchSong(item))),
    total: body.data.totalCount || 0,
    page,
    limit,
    source: 'wy',
  };
}

export const wy: MusicProvider = {
  source: 'wy',
  name: '网易音乐',
  search,
  getLyric,

  /** 歌曲信息里的专辑封面 */
  async getPic(music) {
    const { songId } = expectSource(music, 'wy').meta;
    const { body } = await requestJson('https://music.163.com/weapi/v3/song/detail', {
      headers: { 'User-Agent': UA, Referer: `https://music.163.com/song?id=${songId}`, origin: 'https://music.163.com' },
      form: weapi({ c: `[{"id":${songId}}]`, ids: `[${songId}]` }),
    });
    if (body.code !== 200 || !body.songs.length) throw new Error('获取歌曲信息失败');
    return body.songs[0].al.picUrl;
  },

  leaderboard,
  songlist,

  async hotSearch() {
    const { statusCode, body } = await eapiRequest('/api/search/chart/detail', { id: 'HOT_SEARCH_SONG#@#' });
    if (statusCode !== 200 || body.code !== 200) throw new Error('获取热搜词失败');
    return body.data.itemList.map((item: any) => item.searchWord);
  },

  /** 只给歌曲的联想：`歌名 - 歌手` */
  async tipSearch(keyword) {
    const { statusCode, body } = await requestJson('https://music.163.com/weapi/search/suggest/web', {
      headers: { referer: 'https://music.163.com/', origin: 'https://music.163.com/' },
      form: weapi({ s: keyword }),
    });
    if (statusCode !== 200 || Number(body.code) !== 200) throw new Error('获取搜索建议失败');
    return body.result.songs.map((info: any) => `${info.name} - ${formatSingerName(info.artists, 'name')}`);
  },
};
