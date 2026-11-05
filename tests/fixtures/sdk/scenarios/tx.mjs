/**
 * QQ 音乐的录制场景。说明见 ../gen.mjs，写法参考 kw.mjs。
 * 歌词用自编文字走 mock，按 QQ 的格式加密：deflate → 3DES 变体（lx 的 qrcDecode.js 反方向）→ hex。
 */
import { Buffer } from 'node:buffer';
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import zlib from 'node:zlib';

import { LX_ROOT, loadLx, trimArrays } from '../harness.mjs';

// ---------------------------------------------------------------- QRC 加密

// lx 只导出了解密；把它的 3DES 实现截出来，用加密方向的密钥编排造测试数据
const qrcSrc = readFileSync(join(LX_ROOT, 'src/utils/musicSdk/tx/qrcDecode.js'), 'utf8').replace(/^import .+ from 'pako'$/m, '');
const qrcDir = join(tmpdir(), `rp-sdk-tx-${process.pid}`);
mkdirSync(qrcDir, { recursive: true });
const qrcFile = join(qrcDir, 'qrc.mjs');
writeFileSync(qrcFile, `${qrcSrc}\nexport { tripledes_key_setup, tripledes_crypt, QRC_KEY, DES_ENCRYPT }\n`);
const des = await import(pathToFileURL(qrcFile).href);
rmSync(qrcDir, { recursive: true, force: true });
const { decodeQrc } = await loadLx('utils/musicSdk/tx/qrcDecode.js');

function encodeQrc(text) {
  const deflated = zlib.deflateSync(Buffer.from(text));
  const data = Buffer.alloc(Math.ceil(deflated.length / 8) * 8);
  deflated.copy(data);
  const schedule = des.tripledes_key_setup(des.QRC_KEY, des.DES_ENCRYPT);
  const block = new Uint8Array(8);
  for (let i = 0; i < data.length; i += 8) {
    des.tripledes_crypt(data.subarray(i, i + 8), schedule, block);
    data.set(block, i);
  }
  return data.toString('hex').toUpperCase();
}

// 造好的数据先用 lx 自己解一遍，保证加密方向写对了
for (const sample of ['测试 QRC', 'a'.repeat(100)]) {
  const back = await decodeQrc(encodeQrc(sample));
  if (back !== sample) throw new Error(`QRC 加密结果 lx 解不回来：${back}`);
}

const qrcXml = (content) =>
  [
    '<?xml version="1.0" encoding="utf-8"?>',
    '<QrcInfos>',
    '<QrcHeadInfo SaveTime="1" Version="100"/>',
    '<LyricInfo LyricCount="1">',
    `<Lyric_1 LyricType="1" LyricContent="${content}"/>`,
    '</LyricInfo>',
    '</QrcInfos>',
    '',
  ].join('\n');

// QRC 每行是 [行开始,行时长]，后面每个字跟着 (绝对开始,时长)
const QRC = [
  '[ti:测试歌名]',
  '[ar:测试歌手]',
  '[al:测试专辑]',
  '[by:]',
  '[offset:0]',
  '[0,1500]测(0,300)试(300,400) (700,100)(Live(800,500))(1300,200)',
  // 字的开始早于行开始时按 0 算
  '[1500,2000]第(1400,600)二(2000,500)行(2500,1000)',
  // 没有逐字时间的行只进普通歌词
  '[3500,1000]只有行时间',
  // 行内本来就是 LRC 时间的行也只进普通歌词
  '[00:04.5]混进来的 LRC 行',
  '[5000,1500]第(5000,500)三(5500,500)行(6000,500)',
  '[59950,1000]整(59950,500)分(60450,500)',
  '[3725005,2000]一(3725005,1000)小(3726005,500)时(3726505,500)',
].join('\n');

// 翻译是普通 LRC；时间和原文相差不到 100ms 就换成原文的时间标签
const TRANS = [
  '[ti:测试歌名]',
  '[00:00.00]Test (Live)',
  '[00:01.52]Line two',
  '[00:03.5]//',
  '[00:05.0]Line three',
  '[01:00.00]Minute',
  '[62:05.00]An hour',
].join('\n');

// 罗马音和原文一样是 QRC。首尾两行和 XML 标签挨着，去不干净标签就会多出字
const ROMA = ['[0,1500]ce (0,300)shi (300,400)', '[1500,2000]di (1400,600)er (2000,500)', '[5000,1500]di (5000,500)san (5500,500)'].join('\n');

const PLAIN_LRC = ['[ti:只有 LRC]', '[ar:测试]', '[00:01.00]第一行', '[00:02.50]第二行'].join('\n');

const lyricResp = ({ lyric = '', trans = '', roma = '' }) => ({
  body: JSON.stringify({ code: 0, req: { code: 0, data: { qrc: 1, crypt: 1, lyric, trans, roma } } }),
});
const isLyricReq = (req) => req.body?.includes('GetPlayLyricInfo');

const SONG = {
  id: 'tx_000test0000001',
  name: '测试',
  singer: '测试',
  source: 'tx',
  interval: '03:00',
  meta: { songId: '000test0000001', albumName: '', picUrl: null, qualitys: [], _qualitys: {}, albumId: '', strMediaMid: '', albumMid: '', id: 1 },
};
// 没有数字 songId 时 lx 先用 songmid 查一次歌曲信息
const noSongId = (songmid) => ({ ...SONG, id: `tx_${songmid}`, meta: { ...SONG.meta, songId: songmid, id: undefined } });

// ---------------------------------------------------------------- 截短 HTML

// 榜单期数页和热门标签页是整页 HTML，只留 lx 正则要找的那几段
const PERIOD_ITEM = /<i class="play_cover__btn c_tx_link js_icon_play" data-listkey=".+?" data-listname=".+?" data-tid=".+?" data-date=".+?" .+?<\/i>/g;
const HOT_TAG_ITEM = /class="c_bg_link js_tag_item" data-id="\w+">.+?<\/a>/g;
const KEEP_PERIODS = ['top/26"', 'top/4"', 'top/62"'];

function shrink(text, req) {
  if (req.url.includes('/wk_v15/top.html')) {
    return (text.match(PERIOD_ITEM) ?? []).filter((item) => KEEP_PERIODS.some((k) => item.includes(k))).join('\n');
  }
  if (req.url.includes('/wk_v15/category_playlist.html')) return (text.match(HOT_TAG_ITEM) ?? []).slice(0, 4).join('\n');
  try {
    return JSON.stringify(trimArrays(JSON.parse(text), 3));
  } catch {
    // 歌单分享链接只用它跳转后的地址，页面内容不需要
    return '';
  }
}

const tipSearch = (await loadLx('utils/musicSdk/tx/tipSearch.js')).default;
const fail = (body) => () => ({ body: JSON.stringify(body) });

export default () => [
  { name: 'search', op: 'search', args: ['晴天 周杰伦', 1, 3] },
  { name: 'search-page2', op: 'search', args: ['陈奕迅', 2, 2] },
  { name: 'search-fail', op: 'search', args: ['晴天', 1, 3], mock: fail({ code: 0, 'music.search.SearchCgiService': { code: 2001 } }), rejects: true },
  { name: 'pic', op: 'getPic', args: (r) => [r.search.list[0]] },

  { name: 'lyric-qrc', op: 'getLyric', args: [SONG], mock: () => lyricResp({ lyric: encodeQrc(qrcXml(QRC)), trans: encodeQrc(TRANS), roma: encodeQrc(qrcXml(ROMA)) }) },
  { name: 'lyric-lrc', op: 'getLyric', args: [SONG], mock: () => lyricResp({ lyric: encodeQrc(PLAIN_LRC) }) },
  { name: 'lyric-empty', op: 'getLyric', args: [SONG], mock: () => lyricResp({}) },
  // 解不开的内容 lx 当成没有歌词
  { name: 'lyric-bad-hex', op: 'getLyric', args: [SONG], mock: () => lyricResp({ lyric: 'ABC', trans: '00112233445566778899AABBCCDDEEFF' }) },
  { name: 'lyric-no-songid', op: 'getLyric', args: [noSongId('0039MnYb0qxYhV')], mock: (req) => isLyricReq(req) && lyricResp({ lyric: encodeQrc(qrcXml(QRC)) }) },
  // 同一首歌第二次取歌词时 songId 已经缓存了
  { name: 'lyric-no-songid-cached', op: 'getLyric', args: [noSongId('0039MnYb0qxYhV')], mock: () => lyricResp({ lyric: encodeQrc(PLAIN_LRC) }) },
  { name: 'lyric-songid-fail', op: 'getLyric', args: [noSongId('000test0000002')], mock: fail({ code: 0, req: { code: 1 } }), rejects: true },

  { name: 'boards', op: 'leaderboard.getBoards' },
  { name: 'board-list', op: 'leaderboard.getList', args: ['26', 1], shrink },
  // 期数页已经缓存，只请求榜单
  { name: 'board-list-cached', op: 'leaderboard.getList', args: ['4', 1] },
  { name: 'board-list-fail', op: 'leaderboard.getList', args: ['62', 1], mock: fail({ code: 1 }), rejects: true },

  { name: 'sorts', op: 'songlist.sorts' },
  { name: 'tags', op: 'songlist.getTags', shrink },
  { name: 'list-recommend', op: 'songlist.getList', args: ['-1', null, 1] },
  { name: 'list-recommend-fail', op: 'songlist.getList', args: ['-1', null, 2], mock: fail({ code: 1 }), rejects: true },
  { name: 'list-hot', op: 'songlist.getList', args: ['3', null, 1] },
  { name: 'list-tag', op: 'songlist.getList', args: (r) => ['2', r.tags.tags[0].list[0].id, 2] },
  { name: 'list-hot-tag', op: 'songlist.getList', args: (r) => ['-1', r.tags.hotTags[0].id, 1] },
  { name: 'list-fail', op: 'songlist.getList', args: ['3', null, 1], mock: fail({ code: 1 }), rejects: true },
  { name: 'detail', op: 'songlist.getDetail', args: (r) => [r['list-hot'].list[0].id, 1] },
  // 链接解析只看发出去的请求，歌单接口让它失败，fixture 小一些
  { name: 'detail-link', op: 'songlist.getDetail', args: ['https://y.qq.com/n/ryqq/playlist/7217720898', 1], run: (s, [id]) => s.songList.getListDetail(id), mock: fail({ code: 1 }), rejects: true },
  // 分享链接先打开，跳转后的地址里有 /playlist/<id>
  {
    name: 'detail-share-link',
    op: 'songlist.getDetail',
    args: ['https://i.y.qq.com/n2/m/share/details/taoge.html?platform=11&appshare=android_qq&appversion=9050006&id=7217720898&ADTAG=qfshare', 1],
    run: (s, [id]) => s.songList.getListDetail(id),
    mock: (req) => req.url.includes('fcg_ucc_getcdinfo_byids_cp') && { body: JSON.stringify({ code: 1 }) },
    shrink,
    rejects: true,
  },
  // 分享链接没有跳转时，从 id= 参数里找歌单 id（歌单接口失败，只看请求）
  {
    name: 'detail-share-link-id',
    op: 'songlist.getDetail',
    args: ['https://i.y.qq.com/n2/m/share/details/taoge.html?platform=11&appshare=android_qq&id=7217720898&ADTAG=qfshare', 1],
    run: (s, [id]) => s.songList.getListDetail(id),
    mock: (req) => ({ body: req.url.includes('taoge.html') ? '' : JSON.stringify({ code: 1 }) }),
    rejects: true,
  },
  // 第一个接口说没有这个歌单时，换 uniform_get_Dissinfo 再取一次
  {
    name: 'detail-fallback',
    op: 'songlist.getDetail',
    args: (r) => [r['list-hot'].list[1].id, 1],
    mock: (req) => req.url.includes('fcg_ucc_getcdinfo_byids_cp') && { body: JSON.stringify({ code: 0, subcode: 4000, cdlist: [] }) },
  },
  {
    name: 'detail-fallback-fail',
    op: 'songlist.getDetail',
    args: ['7217720898', 1],
    mock: (req) => ({ body: JSON.stringify(req.url.includes('fcg_ucc_getcdinfo_byids_cp') ? { code: 0, subcode: 4000 } : { code: 0, req_1: { code: 4000 } }) }),
    rejects: true,
  },
  // lx 的 getListDetail(id, tryNum) 把界面传来的 page 当成了重试次数，这里按 tryNum = 0 录，见 songlist.ts
  { name: 'detail-fail', op: 'songlist.getDetail', args: ['7217720898', 1], run: (s, [id]) => s.songList.getListDetail(id), mock: fail({ code: 1 }), rejects: true },

  { name: 'hot', op: 'hotSearch' },
  { name: 'hot-fail', op: 'hotSearch', mock: fail({ code: 1 }), rejects: true },
  // lx 的 tx/index.js 没挂 tipSearch（注释掉了），模块本身还能用，直接调
  { name: 'tip', op: 'tipSearch', args: ['周杰伦'], run: (_s, [kw]) => tipSearch.search(kw) },
  { name: 'tip-fail', op: 'tipSearch', args: ['周杰伦'], run: (_s, [kw]) => tipSearch.search(kw), mock: fail({ code: 1 }), rejects: true },
];
