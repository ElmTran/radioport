/**
 * 网易云排行榜。榜单列表是固定的（lx 也是写死的）；榜单本身是个歌单，
 * 先取全部歌曲 id，再按 id 批量取歌曲详情。
 * 行为参考 lx wy/leaderboard.js。
 */
import { BadResponseError, requestJson, retry } from '../http';
import type { Board, MusicPage } from '../types';
import { toMusicInfo } from '../util';
import { weapi } from './crypto';
import { getSongDetails } from './util';

const LIMIT = 100000;

const BOARDS: [string, string][] = [
  ['19723756', '飙升榜'],
  ['3779629', '新歌榜'],
  ['2884035', '原创榜'],
  ['3778678', '热歌榜'],
  ['991319590', '说唱榜'],
  ['71384707', '古典榜'],
  ['1978921795', '电音榜'],
  ['5453912201', '黑胶VIP爱听榜'],
  ['71385702', 'ACG榜'],
  ['745956260', '韩语榜'],
  ['10520166', '国电榜'],
  ['180106', 'UK排行榜周榜'],
  ['60198', '美国Billboard榜'],
  ['3812895', 'Beatport全球电子舞曲榜'],
  ['21845217', 'KTV唛榜'],
  ['60131', '日本Oricon榜'],
  ['2809513713', '欧美热歌榜'],
  ['2809577409', '欧美新歌榜'],
  ['27135204', '法国 NRJ Vos Hits 周榜'],
  ['3001835560', 'ACG动画榜'],
  ['3001795926', 'ACG游戏榜'],
  ['3001890046', 'ACG VOCALOID榜'],
  ['3112516681', '中国新乡村音乐排行榜'],
  ['5059644681', '日语榜'],
  ['5059633707', '摇滚榜'],
  ['5059642708', '国风榜'],
  ['5338990334', '潜力爆款榜'],
  ['5059661515', '民谣榜'],
  ['6688069460', '听歌识曲榜'],
  ['6723173524', '网络热歌榜'],
  ['6732051320', '俄语榜'],
  ['6732014811', '越南语榜'],
  ['6886768100', '中文DJ榜'],
  ['6939992364', '俄罗斯top hit流行音乐榜'],
  ['7095271308', '泰语榜'],
  ['7356827205', 'BEAT排行榜'],
  ['7325478166', '编辑推荐榜VOL.44 天才女子摇滚乐队boygenius剖白卑微心迹'],
  ['7603212484', 'LOOK直播歌曲榜'],
  ['7775163417', '赏音榜'],
  ['7785123708', '黑胶VIP新歌榜'],
  ['7785066739', '黑胶VIP热歌榜'],
  ['7785091694', '黑胶VIP爱搜榜'],
];

export async function getBoards(): Promise<Board[]> {
  return BOARDS.map(([id, name]) => ({ id: `wy__${id}`, name, bangid: id }));
}

/** 一次取完整个榜。lx 在这里网络错误也重试，最多 6 次 */
export function getList(bangid: string, page: number): Promise<MusicPage> {
  return retry(
    async () => {
      const { statusCode, body } = await requestJson('https://music.163.com/weapi/v3/playlist/detail', {
        form: weapi({ id: bangid, n: LIMIT, p: 1 }),
      });
      if (statusCode !== 200 || body.code !== 200) throw new BadResponseError('获取榜单失败');
      const songs = await getSongDetails(body.playlist.trackIds.map((t: any) => t.id));
      return { list: songs.map(toMusicInfo), total: songs.length, page, limit: LIMIT, source: 'wy' };
    },
    { attempts: 6, network: true },
  );
}
