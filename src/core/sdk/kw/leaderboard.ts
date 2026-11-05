/** 酷我排行榜。榜单列表是固定的（lx 也是写死的），歌曲走 wbd 加密接口 */
import { BadResponseError, requestText, retry } from '../http';
import type { Board, MusicPage } from '../types';
import { decodeName, formatPlayTime, toMusicInfo } from '../util';
import { formatSinger, parseBoardMinfo, wbdBuildParam, wbdDecode } from './util';

const LIMIT = 100;

const BOARDS: [number, string][] = [
  [93, '飙升榜'],
  [17, '新歌榜'],
  [16, '热歌榜'],
  [158, '抖音热歌榜'],
  [292, '铃声榜'],
  [284, '热评榜'],
  [290, 'ACG新歌榜'],
  [286, '台湾KKBOX榜'],
  [279, '冬日暖心榜'],
  [281, '巴士随身听榜'],
  [255, 'KTV点唱榜'],
  [280, '家务进行曲榜'],
  [282, '熬夜修仙榜'],
  [283, '枕边轻音乐榜'],
  [278, '古风音乐榜'],
  [264, 'Vlog音乐榜'],
  [242, '电音榜'],
  [187, '流行趋势榜'],
  [204, '现场音乐榜'],
  [186, 'ACG神曲榜'],
  [185, '最强翻唱榜'],
  [26, '经典怀旧榜'],
  [104, '华语榜'],
  [182, '粤语榜'],
  [22, '欧美榜'],
  [184, '韩语榜'],
  [183, '日语榜'],
  [145, '会员畅听榜'],
  [153, '网红新歌榜'],
  [64, '影视金曲榜'],
  [176, 'DJ嗨歌榜'],
  [106, '真声音'],
  [12, 'Billboard榜'],
  [49, 'iTunes音乐榜'],
  [180, 'beatport电音榜'],
  [13, '英国UK榜'],
  [164, '百大DJ榜'],
  [246, 'YouTube音乐排行榜'],
  [265, '韩国Genie榜'],
  [14, '韩国M-net榜'],
  [8, '香港电台榜'],
  [15, '日本公信榜'],
  [151, '腾讯音乐人原创榜'],
];

export async function getBoards(): Promise<Board[]> {
  return BOARDS.map(([id, name]) => ({ id: `kw__${id}`, name, bangid: String(id) }));
}

export function getList(bangid: string, page: number): Promise<MusicPage> {
  return retry(async () => {
    const param = wbdBuildParam({
      uid: '',
      devId: '',
      sFrom: 'kuwo_sdk',
      user_type: 'AP',
      carSource: 'kwplayercar_ar_6.0.1.0_apk_keluze.apk',
      id: bangid,
      pn: page - 1,
      rn: LIMIT,
    });
    const { statusCode, body } = await requestText(`https://wbd.kuwo.cn/api/bd/bang/bang_info?${param}`);
    const raw = wbdDecode(body);
    const data = raw.data;
    if (statusCode !== 200 || Number(raw.code) !== 200 || !data?.musiclist) throw new BadResponseError('获取榜单失败');

    return {
      list: data.musiclist.map((item: any) =>
        toMusicInfo({
          singer: formatSinger(decodeName(item.artist)),
          name: decodeName(item.name),
          albumName: decodeName(item.album),
          albumId: item.albumId,
          songmid: item.id,
          source: 'kw',
          interval: formatPlayTime(parseInt(item.duration, 10)),
          img: item.pic,
          ...parseBoardMinfo(item.n_minfo),
        }),
      ),
      total: parseInt(data.total, 10),
      page,
      limit: LIMIT,
      source: 'kw',
    };
  });
}
