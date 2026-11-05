/** QQ 音乐。行为参考 lx tx/，由 tests/sdk/replay.test.ts 差分 */
import { BadResponseError, requestJson, retry } from '../http';
import type { MusicPage, MusicProvider } from '../types';
import { expectSource, toMusicInfo, type RawSong } from '../util';
import * as leaderboard from './leaderboard';
import { getLyric } from './lyric';
import * as songlist from './songlist';
import { isZero, parseSearchSong, signRequest } from './util';

const DEFAULT_LIMIT = 50;

/** PC 客户端形状的 searchid：32 位大写 hex + 5 位补零的随机数 */
function searchId(): string {
  let guid = '';
  for (let i = 0; i < 32; i++) guid += Math.floor(Math.random() * 16).toString(16);
  return guid.toUpperCase() + String(Math.floor(Math.random() * 100000)).padStart(5, '0');
}

async function search(keyword: string, page: number, limit: number = DEFAULT_LIMIT): Promise<MusicPage> {
  // 内容不对时 lx 最多试 6 次
  const data = await retry(
    async () => {
      const { body } = await signRequest({
        comm: {
          _channelid: '0',
          _os_version: '6.2.9200-2',
          ct: '19',
          cv: '2151',
          guid: '1F70E520B2EAA7D25E11760783C53CA9',
          patch: '118',
          psrf_access_token_expiresAt: 0,
          psrf_qqaccess_token: '',
          psrf_qqopenid: '',
          psrf_qqunionid: '',
          tmeAppID: 'qqmusic',
          tmeLoginType: 0,
          uin: '0',
          wid: '7223299733393904640',
        },
        'music.search.SearchCgiService': {
          module: 'music.search.SearchCgiService',
          method: 'DoSearchForQQMusicDesktop',
          param: {
            grp: 1,
            num_per_page: limit,
            page_num: page,
            query: keyword,
            remoteplace: 'txt.newclient.top',
            search_type: 0,
            searchid: searchId(),
          },
        },
      });
      const req = body?.['music.search.SearchCgiService'] ?? body?.req;
      if (!req || !isZero(body.code) || !isZero(req.code)) throw new BadResponseError(`搜索失败（code=${body?.code}，req.code=${req?.code}）`);
      return req.data;
    },
    { attempts: 6 },
  );
  const raw: any[] = Array.isArray(data.body.song.list) ? data.body.song.list : [];
  return {
    list: raw
      .map(parseSearchSong)
      .filter((s): s is RawSong => s !== null)
      .map(toMusicInfo),
    total: data.meta.sum,
    page,
    limit,
    source: 'tx',
  };
}

export const tx: MusicProvider = {
  source: 'tx',
  name: 'QQ音乐',
  search,
  getLyric,

  /** 专辑封面的地址是固定规则拼出来的，不用请求 */
  async getPic(music) {
    return `https://y.gtimg.cn/music/photo_new/T002R500x500M000${expectSource(music, 'tx').meta.albumId}.jpg`;
  },

  leaderboard,
  songlist,

  async hotSearch() {
    const { statusCode, body } = await requestJson('https://u.y.qq.com/cgi-bin/musicu.fcg', {
      headers: { Referer: 'https://y.qq.com/portal/player.html' },
      json: {
        comm: {
          ct: '19',
          cv: '1803',
          guid: '0',
          patch: '118',
          psrf_access_token_expiresAt: 0,
          psrf_qqaccess_token: '',
          psrf_qqopenid: '',
          psrf_qqunionid: '',
          tmeAppID: 'qqmusic',
          tmeLoginType: 0,
          uin: '0',
          wid: '0',
        },
        hotkey: {
          method: 'GetHotkeyForQQMusicPC',
          module: 'tencent_musicsoso_hotkey.HotkeyService',
          param: { search_id: '', uin: 0 },
        },
      },
    });
    if (statusCode !== 200 || body.code !== 0) throw new BadResponseError('获取热搜词失败');
    return body.hotkey.data.vec_hotkey.map((item: any) => item.query);
  },

  async tipSearch(keyword) {
    const { statusCode, body } = await requestJson(
      `https://c.y.qq.com/splcloud/fcgi-bin/smartbox_new.fcg?is_xml=0&format=json&key=${encodeURIComponent(keyword)}&loginUin=0&hostUin=0&format=json&inCharset=utf8&outCharset=utf-8&notice=0&platform=yqq&needNewCode=0`,
      { headers: { Referer: 'https://y.qq.com/portal/player.html' } },
    );
    if (statusCode !== 200 || !isZero(body.code)) throw new BadResponseError('获取搜索建议失败');
    return body.data.song.itemlist.map((item: any) => `${item.name} - ${item.singer}`);
  },
};
