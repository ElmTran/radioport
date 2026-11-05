/** 酷我音乐。行为参考 lx kw/，由 tests/sdk/replay.test.ts 差分 */
import { BadResponseError, requestJson, requestText, retry } from '../http';
import type { MusicPage, MusicProvider } from '../types';
import { decodeName, expectSource, formatPlayTime, toMusicInfo } from '../util';
import * as leaderboard from './leaderboard';
import { getLyric } from './lyric';
import * as songlist from './songlist';
import { formatSinger, parseMinfo } from './util';

const DEFAULT_LIMIT = 30;

function search(keyword: string, page: number, limit: number = DEFAULT_LIMIT): Promise<MusicPage> {
  return retry(async () => {
    const { body } = await requestJson(
      `http://search.kuwo.cn/r.s?client=kt&all=${encodeURIComponent(keyword)}&pn=${page - 1}&rn=${limit}&uid=794762570&ver=kwplayer_ar_9.2.2.1&vipver=1&show_copyright_off=1&newver=1&ft=music&cluster=0&strategy=2012&encoding=utf8&rformat=json&vermerge=1&mobi=1&issubtitle=1`,
    );
    if (!body || (body.TOTAL !== '0' && body.SHOW === '0')) throw new BadResponseError('搜索失败');
    const raw: any[] = body.abslist ?? [];
    if (raw.some((info) => !info.N_MINFO)) throw new BadResponseError('搜索结果缺少音质信息');
    return {
      list: raw.map((info) => {
        const seconds = parseInt(info.DURATION, 10);
        return toMusicInfo({
          name: decodeName(info.SONGNAME),
          singer: formatSinger(decodeName(info.ARTIST)),
          source: 'kw',
          songmid: info.MUSICRID.replace('MUSIC_', ''),
          albumId: decodeName(info.ALBUMID || ''),
          // lx 这里给的是数字 0；我们的时长类型是 string | null，未知统一用 null
          interval: Number.isNaN(seconds) ? null : formatPlayTime(seconds),
          albumName: info.ALBUM ? decodeName(info.ALBUM) : '',
          img: null,
          ...parseMinfo(info.N_MINFO),
        });
      }),
      total: parseInt(body.TOTAL, 10),
      page,
      limit,
      source: 'kw',
    };
  });
}

export const kw: MusicProvider = {
  source: 'kw',
  name: '酷我音乐',
  search,
  getLyric,

  async getPic(music) {
    const { songId } = expectSource(music, 'kw').meta;
    const { body } = await requestText(`http://artistpicserver.kuwo.cn/pic.web?corp=kuwo&type=rid_pic&pictype=500&size=500&rid=${songId}`);
    return body.startsWith('http') ? body : null;
  },

  leaderboard,
  songlist,

  async hotSearch() {
    const { statusCode, body } = await requestJson(
      'http://hotword.kuwo.cn/hotword.s?prod=kwplayer_ar_9.3.0.1&corp=kuwo&newver=2&vipver=9.3.0.1&source=kwplayer_ar_9.3.0.1_40.apk&p2p=1&notrace=0&uid=0&plat=kwplayer_ar&rformat=json&encoding=utf8&tabid=1',
      { headers: { 'User-Agent': 'Dalvik/2.1.0 (Linux; U; Android 9;)' } },
    );
    if (statusCode !== 200 || body.status !== 'ok') throw new BadResponseError('获取热搜词失败');
    return body.tagvalue.map((item: any) => item.key);
  },

  async tipSearch(keyword) {
    const { statusCode, body } = await requestJson(`https://tips.kuwo.cn/t.s?corp=kuwo&newver=3&p2p=1&notrace=0&c=mbox&w=${encodeURIComponent(keyword)}&encoding=utf8&rformat=json`);
    if (statusCode !== 200 || !body.WORDITEMS) throw new BadResponseError('获取搜索建议失败');
    return body.WORDITEMS.map((item: any) => item.RELWORD);
  },
};
