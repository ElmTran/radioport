/**
 * 网易云歌单。
 * - 标签：分类标签和热门标签各一个 weapi 接口
 * - 列表：按分类名（tagId 就是分类名，没选时是"全部"）和排序取
 * - 详情：linuxapi 转发 v3/playlist/detail。歌曲多时接口只给前一部分的详情，其余只有 id，再按 id 批量取。
 *   id 可以是链接：…?id=123、…/playlist/123/456/…，其他链接先跟随跳转再找；
 *   链接后面加 `###MUSIC_U` 可以带上登录 Cookie 取私密歌单（和 lx 一样，之后的请求一直带着它）
 * 行为参考 lx wy/songList.js。
 */
import { BadResponseError, requestJson, requestText, retry } from '../http';
import type { SonglistDetail, SonglistItem, SonglistPage, SonglistSort, SonglistTag, SonglistTags } from '../types';
import { dateFormat, formatPlayCount, toMusicInfo, type RawSong } from '../util';
import { linuxapi, weapi } from './crypto';
import { formatSingers, getSongDetails, parseTracks, sizeWithoutFlac, UA } from './util';

const LIMIT_LIST = 30;
const LIMIT_SONG = 100000;
/** 详情接口给的歌曲详情不全时，每页按 id 补这么多首 */
const DETAIL_PAGE = 1000;

export const sorts: SonglistSort[] = [{ id: 'hot', name: '最热' }];

const weapiPost = (path: string, data: unknown) => requestJson(`https://music.163.com/weapi/${path}`, { form: weapi(data) });

// ---------------------------------------------------------------- 标签

function getTagGroups(): Promise<SonglistTags['tags']> {
  return retry(async () => {
    const { body } = await weapiPost('playlist/catalogue', {});
    if (body.code !== 200) throw new BadResponseError('获取歌单标签失败');
    const categories: Record<string, string> = body.categories;
    const groups: Record<string, SonglistTag[]> = {};
    for (const item of body.sub as any[]) {
      // 分类没有单独的 id，parentId 也用分类名
      const parent = categories[item.category] as string;
      (groups[item.category] ??= []).push({ id: item.name, name: item.name, parentId: parent, parentName: parent, source: 'wy' });
    }
    return Object.keys(categories).map((key) => ({ name: categories[key] as string, list: groups[key] ?? [] }));
  });
}

/** lx 这里失败重试时调成了 getTag（拿到的是分类标签），这里按本意重试热门标签 */
function getHotTags(): Promise<SonglistTag[]> {
  return retry(async () => {
    const { body } = await weapiPost('playlist/hottags', {});
    if (body.code !== 200) throw new BadResponseError('获取热门标签失败');
    return body.tags.map((item: any): SonglistTag => ({ id: item.playlistTag.name, name: item.playlistTag.name, source: 'wy' }));
  });
}

export async function getTags(): Promise<SonglistTags> {
  const [tags, hotTags] = await Promise.all([getTagGroups(), getHotTags()]);
  return { tags, hotTags, source: 'wy' };
}

// ---------------------------------------------------------------- 列表

export function getList(sortId: string, tagId: string | null, page: number): Promise<SonglistPage> {
  return retry(async () => {
    const { body } = await weapiPost('playlist/list', {
      cat: tagId || '全部',
      order: sortId,
      limit: LIMIT_LIST,
      offset: LIMIT_LIST * (page - 1),
      total: true,
    });
    if (body.code !== 200) throw new BadResponseError('获取歌单列表失败');
    return {
      list: body.playlists.map(
        (item: any): SonglistItem => ({
          id: String(item.id),
          name: item.name,
          author: item.creator.nickname ?? '',
          img: item.coverImgUrl ?? null,
          desc: item.description ?? null,
          playCount: formatPlayCount(item.playCount),
          total: item.trackCount,
          time: item.createTime ? dateFormat(item.createTime, 'Y-M-D') : undefined,
          source: 'wy',
        }),
      ),
      total: parseInt(body.total, 10),
      page,
      limit: LIMIT_LIST,
      source: 'wy',
    };
  });
}

// ---------------------------------------------------------------- 详情

const LINK = /^.+(?:\?|&)id=(\d+)(?:&.*$|#.*$|$)/;
const LINK2 = /^.+\/playlist\/(\d+)\/\d+\/.+$/;

/** 和 lx 一样，带过一次 ### 之后一直带着 */
let cookie = 'MUSIC_U=';

/** 打开链接，从跳转后的地址里找 id；找不到时 lx 把整个地址当 id */
async function resolveLink(link: string): Promise<string> {
  let url: string;
  try {
    url = await retry(async () => {
      const resp = await requestText(link);
      if (resp.statusCode > 400) throw new BadResponseError('打开歌单链接失败');
      return resp.url;
    });
  } catch (e) {
    // 链接打不开不算"内容不对"，别让外层的重试再来一遍
    throw e instanceof BadResponseError ? new Error(e.message) : e;
  }
  return LINK.test(url) ? url.replace(LINK, '$1') : url.replace(LINK2, '$1');
}

async function parseListId(raw: string): Promise<string> {
  let id = raw;
  if (id.includes('###')) {
    const [url, token] = id.split('###') as [string, string];
    id = url;
    cookie = `MUSIC_U=${token}`;
  }
  if (!/[?&:/]/.test(id)) return id;
  if (LINK.test(id)) return id.replace(LINK, '$1');
  if (LINK2.test(id)) return id.replace(LINK2, '$1');
  return resolveLink(id);
}

async function fetchDetailBody(id: string): Promise<{ statusCode: number; body: any }> {
  const resp = await requestText('https://music.163.com/api/linux/forward', {
    headers: { 'User-Agent': UA, Cookie: cookie },
    form: linuxapi({ method: 'POST', url: 'https://music.163.com/api/v3/playlist/detail', params: { id, n: LIMIT_SONG, s: 8 } }),
  });
  try {
    return { statusCode: resp.statusCode, body: JSON.parse(resp.body) };
  } catch {
    // 网易云 linux/forward 502 返回 HTML 时回退到 weapi/v3/playlist/detail（和排行榜同一接口）
    return requestJson('https://music.163.com/weapi/v3/playlist/detail', {
      headers: { 'User-Agent': UA, Cookie: cookie },
      form: weapi({ id, n: LIMIT_SONG, s: 8 }),
    });
  }
}

export function getDetail(idOrLink: string, page: number): Promise<SonglistDetail> {
  let id = idOrLink;
  return retry(async () => {
    // lx 每次重试都重新解析一遍 id（对已经解析好的数字 id 没有影响）
    id = await parseListId(id);
    const { statusCode, body } = await fetchDetailBody(id);
    if (statusCode !== 200 || body.code !== 200) throw new BadResponseError('获取歌单详情失败');

    const { playlist, privileges } = body;
    let songs: RawSong[];
    if (playlist.trackIds.length === privileges.length) {
      // 详情是全的。lx 这里不分页，一次返回全部
      songs = parseTracks(playlist.tracks, privileges, { sizeOf: sizeWithoutFlac, singer: formatSingers });
    } else {
      const ids = playlist.trackIds.slice((page - 1) * DETAIL_PAGE, page * DETAIL_PAGE).map((t: any) => t.id);
      try {
        songs = await getSongDetails(ids);
      } catch (e) {
        throw new BadResponseError(e instanceof Error ? e.message : String(e));
      }
    }
    return {
      list: songs.map(toMusicInfo),
      page,
      limit: DETAIL_PAGE,
      total: playlist.trackIds.length,
      source: 'wy',
      info: {
        name: playlist.name,
        img: playlist.coverImgUrl ?? null,
        desc: playlist.description ?? null,
        author: playlist.creator.nickname ?? '',
        playCount: formatPlayCount(playlist.playCount),
      },
    };
  });
}
