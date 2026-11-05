/**
 * 咪咕歌单。id 可以是列表返回的数字 id，也可以是链接：
 * - 带 playlistId= 或 id= 的链接（v5 网页、h5 分享页）
 * - 短链（c.migu.cn/xxx）：请求一次，按跳转后的地址再解析
 * 行为参考 lx mg/songList.js。
 */
import { BadResponseError, requestJson, requestText, retry } from '../http';
import type { SonglistDetail, SonglistInfo, SonglistItem, SonglistPage, SonglistSort, SonglistTag, SonglistTags } from '../types';
import { formatPlayCount } from '../util';
import { parseV5Songs, SUCCESS } from './util';

const LIMIT_LIST = 30;
const LIMIT_SONG = 30;
/** lx 的歌单列表不给总数，写死一个大数让界面能一直翻页 */
const UNKNOWN_TOTAL = 99999;

const HEADERS = {
  'User-Agent': 'Mozilla/5.0 (iPhone; CPU iPhone OS 13_2_3 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/13.0.3 Mobile/15E148 Safari/604.1',
  Referer: 'https://m.music.migu.cn/',
};

export const sorts: SonglistSort[] = [{ id: '15127315', name: '推荐' }];

/** 歌单的几个接口：code 不对时重试，共 3 次；网络错误不重试 */
function request(url: string): Promise<any> {
  return retry(async () => {
    const { body } = await requestJson(url, { headers: HEADERS });
    if (body.code !== SUCCESS) throw new BadResponseError('获取歌单失败');
    return body.data;
  });
}

// ---------------------------------------------------------------- 标签

/** 每个标签是 texts: [名字, id, …] */
const toTag = ({ texts: [name, id] }: { texts: string[] }): SonglistTag => ({ id: String(id), name: name as string, source: 'mg' });

export async function getTags(): Promise<SonglistTags> {
  const [hot, ...groups]: any[] = await request('https://app.c.nf.migu.cn/pc/v1.0/template/musiclistplaza-taglist/release');
  return {
    hotTags: hot.content.map(toTag),
    tags: groups.map(({ header, content }) => ({ name: header.title, list: content.map(toTag) })),
    source: 'mg',
  };
}

// ---------------------------------------------------------------- 列表

/** 推荐页是一棵嵌套的 contents 树，叶子里 resType 2021 的是歌单 */
function collectPlaylists(nodes: any[], out: SonglistItem[] = [], seen = new Set<unknown>()): SonglistItem[] {
  for (const node of nodes) {
    if (node.contents) {
      collectPlaylists(node.contents, out, seen);
      // eslint-disable-next-line eqeqeq -- resType 可能是数字，和 lx 一样宽松比较
    } else if (node.resType == '2021' && !seen.has(node.resId)) {
      seen.add(node.resId);
      out.push({ id: String(node.resId), name: node.txt, author: '', img: node.img ?? null, desc: node.txt2 ?? null, source: 'mg' });
    }
  }
  return out;
}

/** 按标签的列表是模板页：第二个区块是歌单宫格 */
function toGridItem(item: any): SonglistItem {
  const playCount = item.barList[0]?.title;
  return {
    id: String(item.logEvent.contentId),
    name: item.title,
    author: '',
    img: item.imageUrl ?? null,
    desc: '',
    playCount: playCount == null ? undefined : String(playCount),
    source: 'mg',
  };
}

export async function getList(sortId: string, tagId: string | null, page: number): Promise<SonglistPage> {
  const url = tagId
    ? `https://app.c.nf.migu.cn/pc/v1.0/template/musiclistplaza-listbytag/release?pageNumber=${page}&templateVersion=2&tagId=${tagId}`
    : `https://app.c.nf.migu.cn/pc/bmw/page-data/playlist-square-recommend/v1.0?templateVersion=2&pageNo=${page}`;
  const data = await request(url);
  const list = data.contents ? collectPlaylists(data.contents) : data.contentItemList[1].itemList.map(toGridItem);
  return { list, total: UNKNOWN_TOTAL, page, limit: LIMIT_LIST, source: 'mg' };
}

// ---------------------------------------------------------------- 详情

async function getSongs(id: string, page: number) {
  const data = await request(`https://app.c.nf.migu.cn/MIGUM3.0/resource/playlist/song/v2.0?pageNo=${page}&pageSize=${LIMIT_SONG}&playlistId=${id}`);
  return { list: parseV5Songs(data.songList), page, limit: LIMIT_SONG, total: Number(data.totalCount), source: 'mg' as const };
}

/** lx 按 id 缓存歌单信息（翻页时少一次请求），这里每次都取 */
async function getInfo(id: string): Promise<SonglistInfo> {
  const data = await request(`https://c.musicapp.migu.cn/MIGUM3.0/resource/playlist/v2.0?playlistId=${id}`);
  return {
    name: data.title,
    img: data.imgItem.img ?? null,
    desc: data.summary ?? null,
    author: data.ownerName ?? '',
    playCount: formatPlayCount(data.opNumItem.playNum),
  };
}

/** 短链：跳转到别的地址才算解析成功。4xx/5xx 时重试，共 4 次 */
async function resolveLink(link: string, page: number, attempt = 0): Promise<SonglistDetail> {
  if (attempt > 3) throw new BadResponseError('歌单链接解析失败');
  const resp = await requestText(link, {
    headers: { 'User-Agent': 'Mozilla/5.0 (iPhone; CPU iPhone OS 9_1 like Mac OS X) AppleWebKit/601.1.46 (KHTML, like Gecko) Version/9.0 Mobile/13B143 Safari/601.1', Referer: link },
  });
  if (resp.statusCode > 400) return resolveLink(link, page, attempt + 1);
  if (resp.url.split('?')[0] !== link.split('?')[0]) return getDetail(resp.url, page);
  throw new BadResponseError('歌单链接没有跳转');
}

export async function getDetail(idOrLink: string, page: number): Promise<SonglistDetail> {
  let id = idOrLink;
  if (/\/playlist[/?]/.test(id)) {
    // 网页版的 /playlist/123 也会进这里，取不到 id 而失败。lx 就是这样：
    // 它后面还有一个专门匹配 /playlist/123 的分支，但被这个分支截走，永远走不到
    const m = /(?:playlistId|id)=(\d+)/.exec(id);
    if (!m) throw new BadResponseError('歌单链接里没有 id');
    id = m[1] as string;
  } else if (/[?&:/]/.test(id)) {
    return resolveLink(id, page);
  }
  const [songs, info] = await Promise.all([getSongs(id, page), getInfo(id)]);
  return { ...songs, info };
}
