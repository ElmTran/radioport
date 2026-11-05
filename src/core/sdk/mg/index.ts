/** 咪咕音乐。行为参考 lx mg/，由 tests/sdk/replay.test.ts 差分 */
import { BadResponseError, requestJson } from '../http';
import type { MusicPage, MusicProvider } from '../types';
import { expectSource } from '../util';
import * as leaderboard from './leaderboard';
import { getLyric } from './lyric';
import * as songlist from './songlist';
import { getMusicInfos, mgFetch, parseSearchSongs, searchHeaders, SUCCESS } from './util';

const DEFAULT_LIMIT = 20;

/** 失败不重试（和 lx 一致） */
async function search(keyword: string, page: number, limit: number = DEFAULT_LIMIT): Promise<MusicPage> {
  const { body } = await requestJson(
    `https://jadeite.migu.cn/music_search/v3/search/searchAll?isCorrect=0&isCopyright=1&searchSwitch=%7B%22song%22%3A1%2C%22album%22%3A0%2C%22singer%22%3A0%2C%22tagSong%22%3A1%2C%22mvSong%22%3A0%2C%22bestShow%22%3A1%2C%22songlist%22%3A0%2C%22lyricSong%22%3A0%7D&pageSize=${limit}&text=${encodeURIComponent(keyword)}&pageNo=${page}&sort=0&sid=USS`,
    { headers: searchHeaders(keyword) },
  );
  if (!body || body.code !== SUCCESS) throw new BadResponseError(body?.info ?? '搜索失败');
  const data = body.songResultData ?? { resultList: [], totalCount: 0 };
  return { list: parseSearchSongs(data.resultList), total: parseInt(data.totalCount, 10), page, limit, source: 'mg' };
}

export const mg: MusicProvider = {
  source: 'mg',
  name: '咪咕音乐',
  search,
  getLyric,

  async getPic(music) {
    const { meta } = expectSource(music, 'mg');
    const [info] = await getMusicInfos([meta.songId]);
    if (!info) throw new BadResponseError('没有查到歌曲信息');
    return info.img ?? null;
  },

  leaderboard,
  songlist,

  async hotSearch() {
    const { statusCode, body } = await requestJson('http://jadeite.migu.cn:7090/music_search/v3/search/hotword');
    if (statusCode !== 200 || body.code !== SUCCESS) throw new BadResponseError('获取热搜词失败');
    return body.data.hotwords[0].hotwordList.filter((item: any) => item.resourceType === 'song').map((item: any) => item.word);
  },

  /** lx 移动版没有接上这个接口（index.js 里注释掉了），行为照 mg/tipSearch.js。接口已下线，总是失败 */
  async tipSearch(keyword) {
    const data = await mgFetch(`https://music.migu.cn/v3/api/search/suggest?keyword=${encodeURIComponent(keyword)}`, { headers: { referer: 'https://music.migu.cn/v3' } });
    return data.songs.map((info: any) => `${info.name} - ${info.singerName}`);
  },
};
