/** 酷狗排行榜。榜单列表是固定的（lx 也是写死的），歌曲走移动端排行接口 */
import { BadResponseError, requestJson, retry } from '../http';
import type { Board, MusicPage } from '../types';
import { decodeName, formatPlayTime, formatSingerName, toMusicInfo } from '../util';
import { toQualities } from './util';

const LIMIT = 100;

const BOARDS: [number, string][] = [
  [8888, 'TOP500'],
  [6666, '飙升榜'],
  [59703, '蜂鸟流行音乐榜'],
  [52144, '抖音热歌榜'],
  [52767, '快手热歌榜'],
  [24971, 'DJ热歌榜'],
  [23784, '网络红歌榜'],
  [44412, '说唱先锋榜'],
  [31308, '内地榜'],
  [33160, '电音榜'],
  [31313, '香港地区榜'],
  [51341, '民谣榜'],
  [54848, '台湾地区榜'],
  [31310, '欧美榜'],
  [33162, 'ACG新歌榜'],
  [31311, '韩国榜'],
  [31312, '日本榜'],
  [49225, '80后热歌榜'],
  [49223, '90后热歌榜'],
  [49224, '00后热歌榜'],
  [33165, '粤语金曲榜'],
  [33166, '欧美金曲榜'],
  [33163, '影视金曲榜'],
  [51340, '伤感榜'],
  [35811, '会员专享榜'],
  [37361, '雷达榜'],
  [21101, '分享榜'],
  [46910, '综艺新歌榜'],
  [30972, '酷狗音乐人原创榜'],
  [60170, '闽南语榜'],
  [65234, '儿歌榜'],
  [4681, '美国BillBoard榜'],
  [25028, 'Beatport电子舞曲榜'],
  [4680, '英国单曲榜'],
  [38623, '韩国Melon音乐榜'],
  [42807, 'joox本地热歌榜'],
  [36107, '小语种热歌榜'],
  [4673, '日本公信榜'],
  [46868, '日本SPACE SHOWER榜'],
  [42808, 'KKBOX风云榜'],
  [60171, '越南语榜'],
  [60172, '泰语榜'],
  [59895, 'R&B榜'],
  [59896, '摇滚榜'],
  [59897, '爵士榜'],
  [59898, '乡村音乐榜'],
  [59900, '纯音乐榜'],
  [59899, '古典榜'],
  [22603, '5sing音乐榜'],
  [21335, '繁星音乐榜'],
  [33161, '古风新歌榜'],
];

export async function getBoards(): Promise<Board[]> {
  return BOARDS.map(([id, name]) => ({ id: `kg__${id}`, name, bangid: String(id) }));
}

const toSong = (item: any) =>
  toMusicInfo({
    singer: formatSingerName(item.authors, 'author_name'),
    name: decodeName(item.songname),
    albumName: decodeName(item.remark),
    albumId: item.album_id,
    songmid: item.audio_id,
    source: 'kg',
    interval: formatPlayTime(item.duration),
    img: null,
    hash: item.hash,
    // 大小为 0 表示没有这个音质
    ...toQualities(
      (
        [
          ['128k', item.filesize, item.hash],
          ['320k', item['320filesize'], item['320hash']],
          ['flac', item.sqfilesize, item.sqhash],
          ['flac24bit', item.filesize_high, item.hash_high],
        ] as const
      ).filter(([, size]) => size !== 0),
    ),
  });

/** 错误码不对时重试，共 3 次；网络错误不重试（和 lx 一致） */
export function getList(bangid: string, page: number): Promise<MusicPage> {
  return retry(async () => {
    const { body } = await requestJson(
      `http://mobilecdnbj.kugou.com/api/v3/rank/song?version=9108&ranktype=1&plat=0&pagesize=${LIMIT}&area_code=1&page=${page}&rankid=${bangid}&with_res_tag=0&show_portrait_mv=1`,
    );
    // eslint-disable-next-line eqeqeq -- 和 lx 一样宽松比较
    if (body.errcode != 0) throw new BadResponseError('获取榜单失败');
    return {
      list: body.data.info.map(toSong),
      total: Number(body.data.total),
      page,
      limit: LIMIT,
      source: 'kg',
    };
  });
}
