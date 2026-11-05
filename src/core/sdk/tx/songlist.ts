/**
 * QQ 音乐歌单。
 * - 列表：sortId 为 -1（推荐）且没选标签时走推荐接口，否则按分类 id 取（没选标签时 sortId 本身就当分类 id）
 * - 详情：先走 fcg_ucc_getcdinfo，取不到再走 uniform_get_Dissinfo；
 *   id 可以是链接：y.qq.com/n/ryqq/playlist/123，或者带 id=123 的分享链接（短链先跟随跳转再找）
 * 行为参考 lx tx/songList.js。
 */
import { BadResponseError, requestJson, requestText, retry } from '../http';
import type { SonglistDetail, SonglistItem, SonglistPage, SonglistSort, SonglistTag, SonglistTags } from '../types';
import { dateFormat, decodeName, formatPlayCount, toMusicInfo } from '../util';
import { parseListSong } from './util';

const LIMIT_LIST = 36;
const LIMIT_SONG = 100000;

export const sorts: SonglistSort[] = [
  { id: '-1', name: '推荐' },
  { id: '3', name: '最热' },
  { id: '2', name: '最新' },
];

/** 带 data 参数的 musicu.fcg GET 请求，lx 的歌单接口都是这个形状 */
const musicuUrl = (data: unknown): string =>
  `https://u.y.qq.com/cgi-bin/musicu.fcg?loginUin=0&hostUin=0&format=json&inCharset=utf-8&outCharset=utf-8&notice=0&platform=wk_v15.json&needNewCode=0&data=${encodeURIComponent(JSON.stringify(data))}`;

const descText = (desc: string | null | undefined): string => decodeName(desc).replace(/<br>/g, '\n');

// ---------------------------------------------------------------- 标签

const TAGS_URL = musicuUrl({ tags: { method: 'get_all_categories', param: { qq: '' }, module: 'playlist.PlaylistAllCategoriesServer' } });
const HOT_TAG_ITEMS = /class="c_bg_link js_tag_item" data-id="\w+">.+?<\/a>/g;
const HOT_TAG = /data-id="(\w+)">(.+?)<\/a>/;

function getTagGroups(): Promise<SonglistTags['tags']> {
  return retry(async () => {
    const { body } = await requestJson(TAGS_URL);
    if (body.code !== 0) throw new BadResponseError('获取歌单标签失败');
    return body.tags.data.v_group.map((group: any) => ({
      name: group.group_name,
      list: group.v_item.map(
        (item: any): SonglistTag => ({
          id: String(item.id),
          name: item.name,
          parentId: String(group.group_id),
          parentName: group.group_name,
          source: 'tx',
        }),
      ),
    }));
  });
}

/** 热门标签只有 PC 版分类页的 HTML 里有 */
function getHotTags(): Promise<SonglistTag[]> {
  return retry(async () => {
    const { statusCode, body: html } = await requestText('https://c.y.qq.com/node/pc/wk_v15/category_playlist.html');
    if (statusCode !== 200) throw new BadResponseError('获取热门标签失败');
    const tags: SonglistTag[] = [];
    for (const item of html.match(HOT_TAG_ITEMS) ?? []) {
      const m = HOT_TAG.exec(item);
      if (m) tags.push({ id: String(parseInt(m[1] as string, 10)), name: m[2] as string, source: 'tx' });
    }
    return tags;
  });
}

export async function getTags(): Promise<SonglistTags> {
  const [tags, hotTags] = await Promise.all([getTagGroups(), getHotTags()]);
  return { tags, hotTags, source: 'tx' };
}

// ---------------------------------------------------------------- 列表

async function getRecommendList(page: number): Promise<SonglistPage> {
  const { body } = await requestJson(
    musicuUrl({
      comm: { cv: 1602, ct: 20 },
      playlist: {
        module: 'music.playlist.PlaylistSquare',
        method: 'GetRecommendWhole',
        param: { IsReqFeed: true, FeedReq: { From: (page - 1) * LIMIT_LIST, Size: LIMIT_LIST } },
      },
    }),
  );
  // lx 这里失败不重试
  if (body.code !== 0) throw new Error('获取推荐歌单失败');
  const feed = body.playlist.data.FeedRsp;
  return {
    list: ((feed.List as any[] | undefined) ?? []).map(({ Playlist: { basic } }): SonglistItem => ({
      id: String(basic.tid),
      name: decodeName(basic.title),
      author: decodeName(basic.creator.nick),
      img: (basic.cover.medium_url || basic.cover.default_url) ?? null,
      desc: descText(basic.desc),
      playCount: formatPlayCount(basic.play_cnt),
      total: basic.song_cnt,
      time: basic.modify_time ? dateFormat(basic.modify_time * 1000, 'Y-M-D') : undefined,
      source: 'tx',
    })),
    total: feed.FromLimit,
    page,
    limit: LIMIT_LIST,
    source: 'tx',
  };
}

export function getList(sortId: string, tagId: string | null, page: number): Promise<SonglistPage> {
  if (!tagId && sortId === '-1') return getRecommendList(page);
  const id = parseInt(tagId || sortId, 10);
  return retry(async () => {
    const { body } = await requestJson(
      musicuUrl({
        comm: { cv: 1602, ct: 20 },
        playlist: {
          method: 'get_category_content',
          param: { titleid: id, caller: '0', category_id: id, size: LIMIT_LIST, page: page - 1, use_page: 1 },
          module: 'playlist.PlayListCategoryServer',
        },
      }),
    );
    if (body.code !== 0) throw new BadResponseError('获取歌单列表失败');
    const { content } = body.playlist.data;
    return {
      list: content.v_item.map(({ basic }: any): SonglistItem => ({
        id: String(basic.tid),
        name: basic.title,
        author: basic.creator.nick ?? '',
        img: (basic.cover.medium_url || basic.cover.default_url) ?? null,
        desc: descText(basic.desc),
        playCount: formatPlayCount(basic.play_cnt),
        source: 'tx',
      })),
      total: content.total_cnt,
      page,
      limit: LIMIT_LIST,
      source: 'tx',
    };
  });
}

// ---------------------------------------------------------------- 详情

const LINK_PLAYLIST = /\/playlist\/(\d+)/;
const LINK_ID = /id=(\d+)/;

/** 跟随短链跳转，返回最终地址 */
function resolveLink(link: string): Promise<string> {
  return retry(async () => {
    const { url, statusCode } = await requestText(link);
    if (statusCode > 400) throw new BadResponseError('打开歌单链接失败');
    return url;
  });
}

async function parseListId(idOrLink: string): Promise<string> {
  if (!/[?&:/]/.test(idOrLink)) return idOrLink;
  const link = LINK_PLAYLIST.test(idOrLink) ? idOrLink : await resolveLink(idOrLink);
  const m = LINK_PLAYLIST.exec(link) ?? LINK_ID.exec(link);
  if (!m) throw new Error('无法从链接里找到歌单 id');
  return m[1] as string;
}

const detailHeaders = (id: string) => ({ Origin: 'https://y.qq.com', Referer: `https://y.qq.com/n/yqq/playsquare/${id}.html` });

/** 备用接口：第一个接口说没有这个歌单时用 */
async function getDetailByDissinfo(id: string): Promise<SonglistDetail> {
  const body = await retry(async () => {
    const { body } = await requestJson('https://u.y.qq.com/cgi-bin/musicu.fcg', {
      headers: detailHeaders(id),
      json: {
        comm: { cv: 4747474, ct: 24, format: 'json', inCharset: 'utf-8', outCharset: 'utf-8', platform: 'yqq.json', needNewCode: 1, uin: 0 },
        req_1: {
          module: 'music.srfDissInfo.aiDissInfo',
          method: 'uniform_get_Dissinfo',
          param: { disstid: parseInt(id, 10), userinfo: 1, tag: 1, orderlist: 1, song_begin: 0, song_num: LIMIT_SONG, onlysonglist: 0, enc_host_uin: '' },
        },
      },
    });
    if (body.code !== 0) throw new BadResponseError('获取歌单详情失败');
    return body;
  });
  // 接口通了但歌单本身取不到：不重试
  if (body.req_1.code !== 0) throw new Error('获取歌单详情失败');
  const { dirinfo, songlist, total_song_num } = body.req_1.data;
  return {
    list: songlist.map((item: any) => toMusicInfo(parseListSong(item))),
    page: 1,
    limit: LIMIT_SONG,
    total: total_song_num,
    source: 'tx',
    info: {
      name: dirinfo.title,
      img: dirinfo.picurl ?? null,
      desc: descText(dirinfo.desc ?? ''),
      author: dirinfo.host_nick ?? '',
      playCount: formatPlayCount(dirinfo.listennum),
    },
  };
}

/**
 * 一次返回全部歌曲，page 总是 1。
 * lx 的 getListDetail(id, tryNum) 被界面当成 (id, page) 调用，page 顶替了重试计数，
 * 实际只试 3 - page 次；这里按它的本意总是试 3 次。
 */
export async function getDetail(idOrLink: string, _page: number): Promise<SonglistDetail> {
  const id = await parseListId(idOrLink);
  const body = await retry(async () => {
    const { body } = await requestJson(
      `https://c.y.qq.com/qzone/fcg-bin/fcg_ucc_getcdinfo_byids_cp.fcg?type=1&json=1&utf8=1&onlysong=0&new_format=1&disstid=${id}&loginUin=0&hostUin=0&format=json&inCharset=utf8&outCharset=utf-8&notice=0&platform=yqq.json&needNewCode=0`,
      { headers: detailHeaders(id) },
    );
    if (body.code !== 0) throw new BadResponseError('获取歌单详情失败');
    return body;
  });
  if (body.subcode !== 0 || !body.cdlist) return getDetailByDissinfo(id);

  const cd = body.cdlist[0];
  return {
    list: cd.songlist.map((item: any) => toMusicInfo(parseListSong(item))),
    page: 1,
    limit: cd.songlist.length + 1,
    total: cd.songlist.length,
    source: 'tx',
    info: {
      name: cd.dissname,
      img: cd.logo ?? null,
      desc: descText(cd.desc),
      author: cd.nickname ?? '',
      playCount: formatPlayCount(cd.visitnum),
    },
  };
}
