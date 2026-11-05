/** 酷狗音乐。行为参考 lx kg/，由 tests/sdk/replay.test.ts 差分 */
import { BadResponseError, requestJson, retry } from '../http';
import type { MusicPage, MusicProvider } from '../types';
import { decodeName, expectSource, formatPlayTime, formatSingerName, toMusicInfo } from '../util';
import * as leaderboard from './leaderboard';
import { getLyric } from './lyric';
import * as songlist from './songlist';
import { kgFetch, PC_CLIENT_HEADERS, toQualities } from './util';

const DEFAULT_LIMIT = 30;

function toSong(raw: any) {
  return toMusicInfo({
    // 歌手名在 formatSingerName 里解过一次实体，lx 又解了一次，保持一致
    singer: decodeName(formatSingerName(raw.Singers, 'name')),
    name: decodeName(`${raw.OriSongName}${raw.Suffix ? ` ${raw.Suffix}` : ''}`),
    albumName: decodeName(raw.AlbumName),
    albumId: raw.AlbumID,
    songmid: raw.Audioid,
    source: 'kg',
    interval: formatPlayTime(raw.Duration),
    img: null,
    hash: raw.FileHash,
    // 大小为 0 表示没有这个音质
    ...toQualities(
      (
        [
          ['128k', raw.FileSize, raw.FileHash],
          ['320k', raw.HQFileSize, raw.HQFileHash],
          ['flac', raw.SQFileSize, raw.SQFileHash],
          ['flac24bit', raw.ResFileSize, raw.ResFileHash],
        ] as const
      ).filter(([, size]) => size !== 0),
    ),
  });
}

/**
 * 同一首歌的其他版本放在 Grp 里。lx 本意是把它们也列出来，但去重时用错了 key，
 * 实际上 Grp 一首都不会加进去；这里照 lx 的实际行为，只取顶层结果。
 */
function search(keyword: string, page: number, limit: number = DEFAULT_LIMIT): Promise<MusicPage> {
  return retry(async () => {
    const { body } = await requestJson(
      `https://songsearch.kugou.com/song_search_v2?keyword=${encodeURIComponent(keyword)}&page=${page}&pagesize=${limit}&userid=0&clientver=&platform=WebFilter&filter=2&iscorrection=1&privilege_filter=0&area_code=1`,
    );
    if (!body || body.error_code !== 0) throw new BadResponseError('搜索失败');
    const seen = new Set<string>();
    const list = [];
    for (const item of body.data.lists as any[]) {
      const key = `${item.Audioid}${item.FileHash}`;
      if (seen.has(key)) continue;
      seen.add(key);
      list.push(toSong(item));
    }
    return { list, total: Number(body.data.total), page, limit, source: 'kg' };
  });
}

export const kg: MusicProvider = {
  source: 'kg',
  name: '酷狗音乐',
  search,
  getLyric,

  async getPic(music) {
    const { name, singer, meta } = expectSource(music, 'kg');
    const { body } = await requestJson('http://media.store.kugou.com/v1/get_res_privilege', {
      headers: PC_CLIENT_HEADERS,
      json: {
        appid: 1001,
        area_code: '1',
        behavior: 'play',
        clientver: '9020',
        need_hash_offset: 1,
        relate: 1,
        resource: [{ album_audio_id: meta.songId, album_id: meta.albumId, hash: meta.hash, id: 0, name: `${singer} - ${name}.mp3`, type: 'audio' }],
        token: '',
        userid: 2626431536,
        vip: 1,
      },
    });
    if (body.error_code !== 0) throw new BadResponseError('获取封面失败');
    const info = body.data[0].info;
    const img = info.imgsize ? info.image.replace('{size}', info.imgsize[0]) : info.image;
    if (!img) throw new BadResponseError('没有封面');
    return img;
  },

  leaderboard,
  songlist,

  async hotSearch() {
    const { statusCode, body } = await requestJson('http://gateway.kugou.com/api/v3/search/hot_tab?signature=ee44edb9d7155821412d220bcaf509dd&appid=1005&clientver=10026&plat=0', {
      headers: {
        dfid: '1ssiv93oVqMp27cirf2CvoF1',
        mid: '156798703528610303473757548878786007104',
        clienttime: '1584257267',
        'x-router': 'msearch.kugou.com',
        'user-agent': 'Android9-AndroidPhone-10020-130-0-searchrecommendprotocol-wifi',
        'kg-rc': '1',
      },
    });
    if (statusCode !== 200 || body.errcode !== 0) throw new BadResponseError('获取热搜词失败');
    return body.data.list.flatMap((item: any) => item.keywords.map((k: any) => decodeName(k.keyword)));
  },

  /** lx 移动版没有接上这个接口（index.js 里注释掉了），行为照 kg/tipSearch.js */
  async tipSearch(keyword) {
    const data = await kgFetch(`https://searchtip.kugou.com/getSearchTip?MusicTipCount=10&keyword=${encodeURIComponent(keyword)}`, { headers: { referer: 'https://www.kugou.com/' } }, { loose: true });
    return data[0].RecordDatas.map((item: any) => item.HintInfo);
  },
};
