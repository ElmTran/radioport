/**
 * QQ 音乐排行榜。榜单列表是固定的（lx 也是写死的）。
 * 取榜单要带"期数"（日榜是日期、周榜是周数），期数从 PC 版的榜单页 HTML 里抠出来，缓存一份。
 * 行为参考 lx tx/leaderboard.js。
 */
import { BadResponseError, requestJson, requestText, retry } from '../http';
import type { Board, MusicPage } from '../types';
import { toMusicInfo } from '../util';
import { parseListSong } from './util';

const LIMIT = 300;

const BOARDS: [number, string][] = [
  [4, '流行指数榜'],
  [26, '热歌榜'],
  [27, '新歌榜'],
  [62, '飙升榜'],
  [58, '说唱榜'],
  [57, '喜力电音榜'],
  [28, '网络歌曲榜'],
  [5, '内地榜'],
  [3, '欧美榜'],
  [59, '香港地区榜'],
  [16, '韩国榜'],
  [60, '抖快榜'],
  [29, '影视金曲榜'],
  [17, '日本榜'],
  [52, '腾讯音乐人原创榜'],
  [36, 'K歌金曲榜'],
  [61, '台湾地区榜'],
  [63, 'DJ舞曲榜'],
  [64, '综艺新歌榜'],
  [65, '国风热歌榜'],
  [67, '听歌识曲榜'],
  [72, '动漫音乐榜'],
  [73, '游戏音乐榜'],
  [75, '有声榜'],
  [131, '校园音乐人排行榜'],
];

export async function getBoards(): Promise<Board[]> {
  return BOARDS.map(([id, name]) => ({ id: `tx__${id}`, name, bangid: String(id) }));
}

// ---------------------------------------------------------------- 期数

const PERIOD_ITEMS = /<i class="play_cover__btn c_tx_link js_icon_play" data-listkey=".+?" data-listname=".+?" data-tid=".+?" data-date=".+?" .+?<\/i>/g;
const PERIOD = /data-listname="(.+?)" data-tid=".*?\/(.+?)" data-date="(.+?)" .+?<\/i>/;

/**
 * 期数缓存：榜单 id → 期数。lx 一直不过期；播放器常驻后台，跨天以后会拿到旧榜，
 * 所以这里一小时后重新抓。
 */
const PERIOD_TTL = 60 * 60 * 1000;
let periods = new Map<string, string>();
let periodsAt = 0;

/** 抓榜单页，刷新所有榜的期数。页面结构变了（一个都匹配不到）就报错，不重试 */
async function fetchPeriods(): Promise<void> {
  const { body: html } = await requestText('https://c.y.qq.com/node/pc/wk_v15/top.html');
  const items = html.match(PERIOD_ITEMS);
  if (!items) throw new Error('解析榜单期数失败');
  const next = Date.now() - periodsAt > PERIOD_TTL ? new Map<string, string>() : periods;
  for (const item of items) {
    const m = PERIOD.exec(item);
    if (m) next.set(m[2] as string, m[3] as string);
  }
  periods = next;
  periodsAt = Date.now();
}

async function getPeriod(bangid: number): Promise<string | undefined> {
  const key = String(bangid);
  if (Date.now() - periodsAt > PERIOD_TTL || !periods.has(key)) await fetchPeriods();
  return periods.get(key);
}

// ---------------------------------------------------------------- 榜单歌曲

/** 一次取完（最多 300 首），page 总是 1 */
export function getList(bangid: string, _page: number): Promise<MusicPage> {
  const topid = parseInt(bangid, 10);
  return retry(async () => {
    const period = await getPeriod(topid);
    const { body } = await requestJson('https://u.y.qq.com/cgi-bin/musicu.fcg', {
      headers: { 'User-Agent': 'Mozilla/5.0 (compatible; MSIE 9.0; Windows NT 6.1; WOW64; Trident/5.0)' },
      json: {
        toplist: { module: 'musicToplist.ToplistInfoServer', method: 'GetDetail', param: { topid, num: LIMIT, period } },
        comm: { uin: 0, format: 'json', ct: 20, cv: 1859 },
      },
    });
    if (body.code !== 0) throw new BadResponseError('获取榜单失败');
    const songs: any[] = body.toplist.data.songInfoList;
    return {
      list: songs.map((item) => toMusicInfo(parseListSong(item))),
      total: songs.length,
      page: 1,
      limit: LIMIT,
      source: 'tx',
    };
  });
}
