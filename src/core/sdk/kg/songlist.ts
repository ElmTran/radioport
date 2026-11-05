/**
 * 酷狗歌单广场：排序、标签、列表。歌单详情和链接解析在 ./detail.ts。
 * 行为参考 lx kg/songList.js。
 */
import { BadResponseError, requestJson, retry } from '../http';
import type { SonglistItem, SonglistPage, SonglistSort, SonglistTag, SonglistTags } from '../types';
import { dateFormat, formatPlayCount } from '../util';

export { getDetail } from './detail';

const SPECIAL_API = 'http://www2.kugou.kugou.com/yueku/v9/special/getSpecial';

export const sorts: SonglistSort[] = [
  { id: '5', name: '推荐' },
  { id: '6', name: '最热' },
  { id: '7', name: '最新' },
  { id: '3', name: '热藏' },
  { id: '8', name: '飙升' },
];
const RECOMMEND_SORT = '5';

/** 广场的几个接口都用 status === 1 表示成功；失败重试，共 3 次，网络错误不重试 */
function requestSpecial(url: string): Promise<any> {
  return retry(async () => {
    const { body } = await requestJson(url);
    if (body?.status !== 1) throw new BadResponseError('获取歌单广场失败');
    return body;
  });
}

/** 不带标签时取的是全部歌单的分页信息，同时也是标签列表的接口 */
const infoUrl = (tagId: string | null): string => (tagId ? `${SPECIAL_API}?is_smarty=1&cdn=cdn&t=5&c=${tagId}` : `${SPECIAL_API}?is_smarty=1&`);

// ---------------------------------------------------------------- 标签

export async function getTags(): Promise<SonglistTags> {
  const body = await requestSpecial(infoUrl(null));
  const hot = body.data.hotTag;
  const hotTags: SonglistTag[] =
    hot.status === 1 ? Object.values(hot.data).map((tag: any) => ({ id: String(tag.special_id), name: tag.special_name, source: 'kg' })) : [];
  const tags = Object.entries(body.data.tagids).map(([name, group]: [string, any]) => ({
    name,
    list: group.data.map(
      (tag: any): SonglistTag => ({
        id: String(tag.id),
        name: tag.name,
        parentId: tag.parent_id == null ? undefined : String(tag.parent_id),
        parentName: tag.pname == null ? undefined : String(tag.pname),
        source: 'kg',
      }),
    ),
  }));
  return { tags, hotTags, source: 'kg' };
}

// ---------------------------------------------------------------- 列表

function toItem(item: any): SonglistItem {
  // 推荐接口给的是格式化好的 total_play_count，其余接口给数字 play_count
  const playCount = item.total_play_count || formatPlayCount(item.play_count);
  const total = item.songcount;
  return {
    id: `id_${item.specialid}`,
    name: item.specialname,
    author: item.nickname ?? '',
    img: (item.img || item.imgurl) ?? null,
    desc: item.intro ?? null,
    playCount: String(playCount),
    total: total == null ? undefined : Number(total),
    time: dateFormat(item.publish_time || item.publishtime, 'Y-M-D') || undefined,
    source: 'kg',
  };
}

/** 首页推荐（只在"推荐"排序、不带标签的第一页出现，排在列表最前面） */
function getRecommend(): Promise<SonglistItem[]> {
  return retry(async () => {
    const { body } = await requestJson('http://everydayrec.service.kugou.com/guess_special_recommend', {
      headers: { 'User-Agent': 'KuGou2012-8275-web_browser_event_handler' },
      json: {
        appid: 1001,
        clienttime: 1566798337219,
        clientver: 8275,
        key: 'f1f93580115bb106680d2375f8032d96',
        mid: '21511157a05844bd085308bc76ef3343',
        platform: 'pc',
        userid: '262643156',
        return_min: 6,
        return_max: 15,
      },
    });
    if (body?.status !== 1) throw new BadResponseError('获取推荐歌单失败');
    return body.data.special_list.map(toItem);
  });
}

/**
 * 列表和分页信息是两个接口。lx 会按标签缓存分页信息（翻页时少一次请求），
 * 这里每次都取：分页信息只有总数，翻页时多一个请求无妨。
 */
export async function getList(sortId: string, tagId: string | null, page: number): Promise<SonglistPage> {
  const [list, params, recommend] = await Promise.all([
    requestSpecial(`${SPECIAL_API}?is_ajax=1&cdn=cdn&t=${sortId}&c=${tagId ?? ''}&p=${page}`).then((body) => body.special_db.map(toItem) as SonglistItem[]),
    requestSpecial(infoUrl(tagId)).then((body) => body.data.params),
    !tagId && page === 1 && sortId === RECOMMEND_SORT ? getRecommend() : Promise.resolve([]),
  ]);
  return {
    list: [...recommend, ...list],
    limit: Number(params.pagesize),
    // 平台返回的页码（接口不带页码参数，总是 1），和 lx 一致
    page: Number(params.p ?? page),
    total: Number(params.total),
    source: 'kg',
  };
}
