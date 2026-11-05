/**
 * 酷狗歌单详情。id 和链接的种类很多（lx kg/songList.js 的 getListDetail / getUserListDetail）：
 *
 * - `id_123`、纯 id、`.../special/single/123.html`：精选集网页，页面里嵌着 hash 列表
 * - 纯数字：酷狗码（客户端分享出来的口令），先换成歌单信息
 * - 链接：
 *   - 带 global_collection_id 和 chain：m3ws 分享接口
 *   - 带 chain=，或 `.../xxx.html`（xxx 就是 chain）：分享码接口 schain/transfer
 *   - 带 gcid_：先解码成 global_collection_id
 *   - zlist.html：换成 m3ws 的 zlist 接口
 *   - 带 global_collection_id：收藏歌单接口
 *   - 其余（短链等）：请求一次，看跳转地址或页面内容再分派
 *
 * 大部分接口只给 hash，歌曲信息统一由 getMusicInfos 再查。
 */
import { BadResponseError, requestText, retry } from '../http';
import type { SonglistDetail, SonglistInfo } from '../types';
import { decodeName, formatPlayCount } from '../util';
import { getMusicInfos } from './songinfo';
import { IPHONE_UA_11, IPHONE_UA_13, IPHONE_UA_9, kgFetch, parseBody, signH5, signParams } from './util';

const LIMIT = 10000;
const COVER_SIZE = '240';

const SPECIAL_LINK = /^.+\/(\d+)\.html(?:\?.*|&.*$|#.*$|$)/;
const HTML_NAME = /.+\/(\w+).html(?:\?.*|&.*$|#.*$|$)/;

/** 取链接里的参数值。没取到时返回整个链接（和 lx 一样，后续请求会失败） */
const param = (link: string, name: string): string => link.replace(new RegExp(`^.*?${name}=(\\w+)(?:&.*$|#.*$|$)`), '$1');
const cover = (url: string | undefined): string | undefined => url && url.replace('{size}', COVER_SIZE);

const M3WS_HEADERS = (mid: string) => ({
  mid,
  Referer: 'https://m3ws.kugou.com/share/index.php',
  'User-Agent': IPHONE_UA_11,
  dfid: '-',
  clienttime: mid,
});

function detail(list: SonglistDetail['list'], info: SonglistInfo, page = 1, limit = LIMIT, total = list.length): SonglistDetail {
  return { list, page, limit, total, source: 'kg', info };
}

// ---------------------------------------------------------------- 精选集网页

const LIST_DATA = /global\.data = (\[.+\]);/;
const LIST_INFO = /global = {[\s\S]+?name: "(.+)"[\s\S]+?pic: "(.+)"[\s\S]+?};/;
const DESC_PREFIX = '<div class="pc_specail_text pc_singer_tab_content" id="specailIntroduceWrap">';

function parseHtmlDesc(html: string): string | null {
  const start = html.indexOf(DESC_PREFIX);
  if (start < 0) return null;
  const rest = html.substring(start + DESC_PREFIX.length);
  const end = rest.indexOf('</div>');
  return end < 0 ? null : decodeName(rest.substring(0, end));
}

/** 页面里没有歌曲数据时重试，共 3 次 */
async function getBySpecialId(id: string | number): Promise<SonglistDetail> {
  const html = await retry(async () => {
    const { body } = await requestText(`http://www2.kugou.kugou.com/yueku/v9/special/single/${id}-5-9999.html`);
    if (!LIST_DATA.test(body)) throw new BadResponseError('精选集页面里没有歌曲');
    return body;
  });
  const list = await getMusicInfos(JSON.parse((LIST_DATA.exec(html) as RegExpExecArray)[1] as string));
  const info = LIST_INFO.exec(html);
  // 网页里的歌单名没有转义处理，lx 原样显示
  return detail(list, { name: info?.[1] as string, img: info?.[2] ?? null, desc: parseHtmlDesc(html), author: '' });
}

// ---------------------------------------------------------------- 收藏歌单（global_collection_id）

/** 收藏歌单的一页 hash。lx 只试 2 次，网络错误不重试 */
function getGcidPage(id: string, page: number, limit: number): Promise<{ hash: string }[]> {
  const params = `specialid=0&need_sort=1&module=CloudMusic&clientver=11409&pagesize=${limit}&global_collection_id=${id}&userid=0&page=${page}&type=1&area_code=1&appid=1005`;
  return retry(
    async () => {
      const { body } = await requestText(`http://pubsongscdn.tx.kugou.com/v2/get_other_list_file?${params}&signature=${signParams(params)}`);
      const info = parseBody(body)?.data?.info;
      if (info == null) throw new BadResponseError('获取收藏歌单失败');
      return info;
    },
    { attempts: 2 },
  );
}

async function getByGcid(id: string): Promise<SonglistDetail> {
  if (id.length > 1000) throw new Error('收藏歌单 id 不对');
  const params = `appid=1058&specialid=0&global_specialid=${id}&format=jsonp&srcappid=2919&clientver=20000&clienttime=1586163242519&mid=1586163242519&uuid=1586163242519&dfid=-`;
  const info = await kgFetch(`https://mobiles.kugou.com/api/v5/special/info_v2?${params}&signature=${signParams(params, 'web')}`, {
    headers: M3WS_HEADERS('1586163242519'),
  });

  // 一次最多取 300 首，所有页并行
  let left: any = info.songcount;
  const limit = left > 300 ? 300 : left;
  const pages: Promise<{ hash: string }[]>[] = [];
  for (let page = 1; left > 0; page++) {
    left -= limit;
    pages.push(getGcidPage(id, page, limit));
  }
  const list = await getMusicInfos((await Promise.all(pages)).flat());
  return detail(list, {
    name: info.specialname,
    img: cover(info.imgurl) ?? null,
    desc: info.intro ?? null,
    author: info.nickname ?? '',
    playCount: formatPlayCount(info.playcount),
  });
}

/** gcid_xxx → global_collection_id */
async function decodeGcid(gcid: string): Promise<string | undefined> {
  const params = 'dfid=-&appid=1005&mid=0&clientver=20109&clienttime=640612895&uuid=-';
  const body = { ret_info: 1, data: [{ id: gcid, id_type: 2 }] };
  const result = await kgFetch(`https://t.kugou.com/v1/songlist/batch_decode?${params}&signature=${signParams(params, 'android', JSON.stringify(body))}`, {
    method: 'post',
    headers: {
      'User-Agent': 'Mozilla/5.0 (Linux; Android 10; HUAWEI HMA-AL00) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/83.0.4103.106 Mobile Safari/537.36',
      Referer: 'https://m.kugou.com/',
    },
    json: body,
  });
  return result.list[0].global_collection_id;
}

// ---------------------------------------------------------------- 分享码（chain）

const ZLIST_PAGE = 50;

/** m3ws 的分享接口：第一页同时给歌单信息和总数，其余页并行取 */
async function getByGcidChain(id: string, chain: string): Promise<SonglistDetail> {
  const url = (page: number) => {
    const params = `srcappid=2919&clientver=20000&clienttime=1789566751657&mid=1789566751657&uuid=1789566751657&dfid=-&listid=15&type=0&pagesize=${ZLIST_PAGE}&global_collection_id=${id}&page=${page}&share_type=collect&appid=1058&chain=${chain}`;
    return `https://m3ws.kugou.com/v2/zlist/list?${params}&signature=${signParams(params, 'web')}`;
  };
  const headers = M3WS_HEADERS('1586163263991');
  const first = await kgFetch(url(1), { headers });
  const info = first.info[0];
  if (!info) throw new BadResponseError('获取分享歌单失败');

  const pages: Promise<{ hash: string }[]>[] = [Promise.resolve(first.list.info)];
  const totalPage = Math.ceil(info.count / ZLIST_PAGE);
  for (let page = 2; page <= totalPage; page++) pages.push(kgFetch(url(page), { headers }).then((data) => data.list.info));
  const list = await getMusicInfos((await Promise.all(pages)).flat());
  return detail(list, { name: info.name, img: cover(info.pic) ?? null, desc: info.intro ?? null, author: info.list_create_username ?? '' }, 1, LIMIT, Number(info.count));
}

/** 分享页里的歌单信息（phpParam），没有时是 null */
async function getShareInfo(chain: string): Promise<any> {
  const { body } = await requestText(`https://m.kugou.com/share/?chain=${chain}&id=${chain}`, { headers: { 'User-Agent': IPHONE_UA_13 } });
  const m = /var\sphpParam\s=\s({.+?});/.exec(body);
  return m ? JSON.parse(m[1] as string) : null;
}

const shareDetail = (list: SonglistDetail['list'], share: any, page: number, limit: number) =>
  detail(list, { name: share.specialname, img: cover(share.imgurl) ?? null, desc: null, author: share.nickname ?? '' }, page, limit);

/** 分享码只换出了歌单 id：用网页签名的接口取歌曲 */
async function getChainById(id: string | number, page: number, shareInfo: Promise<any>): Promise<SonglistDetail> {
  const limit = 100;
  const signature = signH5({ appid: 1058, type: 0, module: 'playlist', page, pagesize: limit, specialid: id });
  const [share, songs] = await Promise.all([
    shareInfo,
    kgFetch(`https://pubsongscdn.kugou.com/v2/get_other_list_file?srcappid=2919&clientver=20000&appid=1058&type=0&module=playlist&page=${page}&pagesize=${limit}&specialid=${id}&signature=${signature}`, {
      headers: { Referer: 'https://m3ws.kugou.com/share/index.php', 'User-Agent': IPHONE_UA_11, dfid: '-' },
    }).then((data) => getMusicInfos(data.info)),
  ]);
  return shareDetail(songs, share, page, limit);
}

/** 最后的办法：PC 版分享页里嵌着 hash 列表 */
async function getChainByPcPage(chain: string, shareInfo: Promise<any>): Promise<SonglistDetail> {
  const songs = requestText(`http://www.kugou.com/share/${chain}.html`, {
    headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; WOW64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/86.0.4240.198 Safari/537.36' },
  }).then(({ body }) => {
    const m = /var\sdataFromSmarty\s=\s(\[.+?\])/.exec(body);
    if (!m) throw new BadResponseError('分享页里没有歌曲');
    return getMusicInfos(JSON.parse(m[1] as string));
  });
  const [share, list] = await Promise.all([shareInfo, songs]);
  return shareDetail(list, share, 1, LIMIT);
}

async function getByChain(chain: string, page: number): Promise<SonglistDetail> {
  const data = await kgFetch(`http://m.kugou.com/schain/transfer?pagesize=${LIMIT}&chain=${chain}&su=1&page=${page}&n=0.7928855356604456`, {
    headers: { 'User-Agent': IPHONE_UA_9 },
  });
  if (data.list) {
    const list = await getMusicInfos(data.list);
    return detail(list, { name: data.info.name, img: data.info.img ?? null, desc: null, author: data.info.username ?? '' });
  }
  if (data.global_collection_id) {
    const gcid = data.global_collection_id;
    return getByGcidChain(gcid, chain).catch(() => getByGcid(gcid));
  }
  // 两条路都要分享页的歌单信息，只请求一次（lx 用全局缓存达到同样效果）
  const shareInfo = getShareInfo(chain);
  return getChainById(data.id, page, shareInfo).catch(() => getChainByPcPage(chain, shareInfo));
}

// ---------------------------------------------------------------- 酷狗码

const CODE_HEADERS = { 'KG-RC': '1', 'KG-THash': 'network_super_call.cpp:3676261689:379', 'User-Agent': '' };
const CODE_BASE = { appid: 1001, clientver: 9020, mid: '21511157a05844bd085308bc76ef3343', clienttime: 640612895, key: '36164c4015e704673c588ee202b9ecb8' };

/** 酷狗码的 type：1 单曲，2 歌单，3 电台，4 酷狗码，5 别人的播放队列 */
async function getByCode(code: string): Promise<SonglistDetail> {
  const data = await kgFetch('http://t.kugou.com/command/', { method: 'post', headers: CODE_HEADERS, json: { ...CODE_BASE, data: code } });
  const info = data.info;
  if (info.type === 2 && !info.global_collection_id) return getBySpecialId(info.id);
  if (info.global_collection_id) return getByGcid(info.global_collection_id);

  let hashes = data.list;
  if (info.userid != null) {
    hashes = await kgFetch('http://www2.kugou.kugou.com/apps/kucodeAndShare/app/', {
      method: 'post',
      headers: CODE_HEADERS,
      json: { ...CODE_BASE, data: { id: info.id, type: 3, userid: info.userid, collect_type: 0, page: 1, pagesize: info.count } },
    });
  }
  const list = await getMusicInfos(hashes);
  return detail(list, { name: info.name, img: (cover(info.img_size) || info.img) ?? null, desc: null, author: info.username ?? '' }, 1, Number(info.count));
}

// ---------------------------------------------------------------- 链接

/** zlist.html 网页 → m3ws 的 zlist 接口，一次取完 */
function zlistApi(link: string, page: number): string {
  const url = link.replace(/^(.*)zlist\.html/, 'https://m3ws.kugou.com/zlist/list');
  // 只替换第一处，和 lx 一致
  if (url.includes('pagesize')) return url.replace('pagesize=30', `pagesize=${LIMIT}`).replace('page=1', `page=${page}`);
  return `${url}&pagesize=${LIMIT}&page=${page}`;
}

/** zlist 接口的响应只给歌单信息和总数，歌曲按 90 一页再取 */
async function getByZlist(body: any, link: string): Promise<SonglistDetail> {
  const info = body.info['0'];
  let left: any = info.count;
  let page = 0;
  const pages: Promise<{ hash: string }[]>[] = [];
  while (left) {
    const limit = left > 90 ? 90 : left;
    left -= limit;
    page += 1;
    const url = link.replace(/pagesize=\d+/, `pagesize=${limit}`).replace(/page=\d+/, `page=${page}`);
    pages.push(kgFetch(url, { headers: { 'User-Agent': IPHONE_UA_9, Referer: link } }).then((data) => data.list.info));
  }
  const list = await getMusicInfos((await Promise.all(pages)).flat());
  return detail(list, { name: info.name, img: cover(info.pic) ?? null, desc: null, author: info.list_create_username ?? '' }, page);
}

/** 链接里能直接认出来的几种。认不出时返回 null */
async function routeKnownLink(link: string, page: number): Promise<SonglistDetail | null> {
  if (link.includes('global_collection_id') && link.includes('chain')) return getByGcidChain(param(link, 'global_collection_id'), param(link, 'chain'));
  if (link.includes('chain=')) return getByChain(param(link, 'chain'), page);
  if (link.includes('gcid_')) {
    const gcid = /gcid_\w+/.exec(link)?.[0];
    const id = gcid && (await decodeGcid(gcid));
    if (id) return getByGcid(id);
  }
  return null;
}

/** 链接请求非 2xx/3xx 或错误码不对时，整个解析过程重来，共 4 次 */
async function getByLink(input: string, page: number, attempt = 0): Promise<SonglistDetail> {
  if (attempt > 3) throw new BadResponseError('歌单链接解析失败');
  let link = input.includes('#') ? input.replace(/#.*$/, '') : input;

  const known = await routeKnownLink(link, page);
  if (known) return known;
  if (link.includes('.html')) {
    if (link.includes('zlist.html')) link = zlistApi(link, page);
    else if (!link.includes('song.html')) return getByChain(link.replace(HTML_NAME, '$1'), page);
  }
  if (link.includes('global_collection_id')) return getByGcid(param(link, 'global_collection_id'));

  // 短链等：请求一次，按跳转后的地址再认一遍
  const resp = await requestText(link, { headers: { 'User-Agent': IPHONE_UA_9, Referer: link } });
  if (resp.statusCode > 400) return getByLink(link, page, attempt + 1);
  const location = resp.url;
  if (location.split('?')[0] !== link.split('?')[0]) {
    const routed = await routeKnownLink(location, page);
    if (routed) return routed;
    if (location.includes('.html')) {
      if (location.includes('zlist.html')) return getByLink(zlistApi(location, page), page, attempt + 1);
      return getByChain(location.replace(HTML_NAME, '$1'), page);
    }
    if (location.includes('global_collection_id')) return getByGcid(param(location, 'global_collection_id'));
  }

  const body = parseBody(resp.body);
  // 网页：从页面里找 global_collection_id（找不到时 lx 把整页当 id，会因为太长而失败）
  if (typeof body === 'string') return getByGcid(body.replace(/^[\s\S]+?"global_collection_id":"(\w+)"[\s\S]+?$/, '$1'));
  if (body.errcode !== 0) return getByLink(link, page, attempt + 1);
  return getByZlist(body, link);
}

// ---------------------------------------------------------------- 入口

export function getDetail(idOrLink: string, page: number): Promise<SonglistDetail> {
  let id = String(idOrLink);
  if (id.includes('special/single/')) {
    id = id.replace(SPECIAL_LINK, '$1');
  } else if (/https?:/.test(id)) {
    // 分享文案里常带着别的字，从第一个 http 开始取
    return getByLink(id.replace(/^.*?http/, 'http'), page);
  } else if (/^\d+$/.test(id)) {
    return getByCode(id);
  } else if (id.startsWith('id_')) {
    id = id.replace('id_', '');
  }
  return getBySpecialId(id);
}
