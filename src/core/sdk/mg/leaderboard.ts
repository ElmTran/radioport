/** 咪咕排行榜。榜单列表是固定的（lx 也是写死的） */
import { BadResponseError, requestJson, retry } from '../http';
import type { Board, MusicPage } from '../types';
import { toMusicInfo } from '../util';
import { parseResourceSongs, SUCCESS } from './util';

const LIMIT = 200;

const BOARDS: [number, string][] = [
  [27553319, '新歌榜'],
  [27186466, '热歌榜'],
  [27553408, '原创榜'],
  [75959118, '音乐风向榜'],
  [76557036, '彩铃分贝榜'],
  [76557745, '会员臻爱榜'],
  [23189800, '港台榜'],
  [23189399, '内地榜'],
  [19190036, '欧美榜'],
  [83176390, '国风金曲榜'],
];

export async function getBoards(): Promise<Board[]> {
  return BOARDS.map(([id, name]) => ({ id: `mg__${id}`, name, bangid: String(id) }));
}

/** 接口一次给出整个榜单，没有分页。失败重试，共 3 次；网络错误不重试 */
export function getList(bangid: string, page: number): Promise<MusicPage> {
  return retry(async () => {
    const { statusCode, body } = await requestJson(`https://app.c.nf.migu.cn/MIGUM2.0/v1.0/content/querycontentbyId.do?columnId=${bangid}&needAll=0`);
    if (statusCode !== 200 || body.code !== SUCCESS) throw new BadResponseError('获取榜单失败');
    const list = parseResourceSongs(body.columnInfo.contents.map((m: any) => m.objectInfo)).map(toMusicInfo);
    return { list, total: list.length, page, limit: LIMIT, source: 'mg' };
  });
}
