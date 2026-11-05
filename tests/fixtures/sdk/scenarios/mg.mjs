/**
 * 咪咕的录制场景。说明见 ../gen.mjs。
 * 歌词用自编文字走 mock，不把真实歌词提交进 git。
 */
import { Buffer } from 'node:buffer';

import { loadLx, trimArrays } from '../harness.mjs';

// ---------------------------------------------------------------- mrc 加密
//
// lx mg/utils/mrc.js 的 teaDecrypt 是 64 位整数版的 XXTEA 解密（有符号、算术右移）。
// 这里写对应的加密，用来造 mock 的 mrc 密文；lx 解出来的文字就是我们写的歌词，回放时两边都要解对。

const DELTA = 2654435769n;
const KEY = [27303562373562475n, 18014862372307051n, 22799692160172081n, 34058940340699235n];
const i64 = (x) => BigInt.asIntN(64, x);
const mx = (sum, y, z, p, e) => i64((((z >> 5n) ^ (y << 2n)) + ((y >> 3n) ^ (z << 4n))) ^ ((sum ^ y) + (KEY[Number((BigInt(p) & 3n) ^ e)] ^ z)));

function teaEncrypt(v) {
  const n = v.length;
  let z = v[n - 1];
  let sum = 0n;
  for (let rounds = 6 + Math.floor(52 / n); rounds > 0; rounds--) {
    sum = i64(sum + DELTA);
    const e = (sum >> 2n) & 3n;
    for (let p = 0; p < n - 1; p++) {
      const y = v[p + 1];
      z = v[p] = i64(v[p] + mx(sum, y, z, p, e));
    }
    const y = v[0];
    z = v[n - 1] = i64(v[n - 1] + mx(sum, y, z, n - 1, e));
  }
  return v;
}

/** 文本按 UTF-16LE 每 8 字节一组（不足用换行补齐），加密后每组 16 位十六进制 */
function encodeMrc(text) {
  let padded = text;
  while (padded.length % 4) padded += '\n';
  const bytes = Buffer.from(padded, 'utf16le');
  const longs = [];
  for (let i = 0; i < bytes.length; i += 8) longs.push(bytes.readBigInt64LE(i));
  return teaEncrypt(longs)
    .map((l) => BigInt.asUintN(64, l).toString(16).toUpperCase().padStart(16, '0'))
    .join('');
}

// mrc 的逐字时间是绝对时间，跟在字的后面：字(开始,时长)
const MRC = [
  '[ti:测试]',
  '[ar:测试歌手]',
  '[1000,2000]第(1000,300)一(1300,400)句(1700,300)',
  '[3500,1500]第(3500,500)二(4000,500)句 &amp;(4500,500)',
  '  [65432,2000]有缩进(65432,1000)的行(66432,1000)',
  '[70000,500]没有逐字的一行',
  '[1,2]',
  '[3723004,800]原(3723004,400)文(3723404,400)',
].join('\r\n');

const TRC = ['[00:01.00]第一句的翻译', '[00:03.50]第二句的翻译'].join('\n');
const LRC = ['[ti:普通歌词]', '[00:01.00]普通一行', '[00:02.50]第二行'].join('\n');

const LYRIC_BASE = 'https://d.musicapp.migu.cn/data/oss/resource/00/test/';
const SONG = {
  id: 'mg_1',
  name: '测试',
  singer: '测试',
  source: 'mg',
  interval: '03:00',
  meta: {
    songId: '1',
    albumName: '',
    picUrl: null,
    qualitys: [],
    _qualitys: {},
    albumId: '',
    copyrightId: 'C1',
    lrcUrl: `${LYRIC_BASE}lrc`,
    mrcUrl: `${LYRIC_BASE}mrc`,
    trcUrl: `${LYRIC_BASE}trc`,
  },
};
const withUrls = (urls) => ({ ...SONG, meta: { ...SONG.meta, lrcUrl: undefined, mrcUrl: undefined, trcUrl: undefined, ...urls } });

const LYRIC_FILES = { mrc: encodeMrc(MRC), trc: TRC, lrc: LRC, short: '[1000,500]短(1000,500)' };

/** 歌词文件按地址最后一段给内容；overrides 可以让某个文件返回错误码 */
const lyricMock =
  (overrides = {}) =>
  (req) => {
    if (!req.url.startsWith(LYRIC_BASE)) return undefined;
    const name = req.url.slice(LYRIC_BASE.length);
    if (overrides[name]) return overrides[name];
    return { body: LYRIC_FILES[name] ?? '' };
  };

const RESOURCE_INFO = 'https://c.musicapp.migu.cn/MIGUM2.0/v1.0/content/resourceinfo.do?resourceType=2';

// ---------------------------------------------------------------- 造的数据

const audio = (formatType, asize, isize) => ({ formatType, asize, isize });
const searchItem = (extra) => ({
  songId: '11',
  copyrightId: 'C11',
  name: '歌名 &amp; 不解码',
  album: '专辑',
  albumId: '21',
  duration: 245,
  singerList: [{ name: '甲' }, { name: '乙 &amp; 丙' }],
  audioFormats: [audio('PQ', '3000000', '3100000'), audio('HQ', undefined, '7000000'), audio('SQ', '20000000'), audio('ZQ24', '50000000'), audio('ZQ', '1')],
  img3: 'https://img.example/3.jpg',
  lrcUrl: 'https://lrc.example/1',
  mrcurl: 'https://mrc.example/1',
  trcUrl: '',
  ...extra,
});
const SEARCH_MOCK = {
  code: '000000',
  songResultData: {
    totalCount: '15',
    resultList: [
      // 按 copyrightId 去重：版权 id 相同、songId 不同的算重复；songId 相同、版权 id 不同的不算
      [searchItem({}), searchItem({ name: '重复的版权 id', songId: '99' }), searchItem({ name: '同 songId 不同版权', copyrightId: 'C11B' })],
      [
        searchItem({ songId: '', copyrightId: 'C12' }),
        searchItem({ songId: '13', copyrightId: 'C13', img3: undefined, img2: '/data/oss/2.jpg', audioFormats: undefined }),
        searchItem({ songId: '14', copyrightId: 'C14', img3: undefined, img2: undefined, img1: 'http://img.example/1.jpg', duration: 0 }),
      ],
    ],
  },
};

const RESOURCE_MOCK = {
  code: '000000',
  resource: [
    {
      songId: '1',
      copyrightId: 'C1',
      songName: '查到的歌',
      album: '专辑',
      albumId: '2',
      length: '00:03:25',
      artists: [{ name: '歌手' }],
      albumImgs: [{ img: 'https://img.example/a.jpg' }],
      newRateFormats: [
        { formatType: 'PQ', size: '3000000' },
        { formatType: 'ZQ', androidSize: '40000000' },
      ],
      lrcUrl: `${LYRIC_BASE}lrc`,
      mrcUrl: `${LYRIC_BASE}mrc`,
      trcUrl: '',
    },
  ],
};

// ---------------------------------------------------------------- 截短

// 咪咕的歌曲对象字段很多，只截数组不够。按接口只留 lx 会读的字段：
// 我们的实现如果读了别的字段，拿到的是 undefined，结果就和 lx 不一样，回放照样能发现。
const pick = (o, keys) => (o == null ? o : Object.fromEntries(keys.filter((k) => o[k] !== undefined).map((k) => [k, o[k]])));
const pickList = (list, keys) => list?.map((x) => pick(x, keys));

const FORMAT_FIELDS = ['formatType', 'size', 'androidSize', 'asize', 'isize'];
const LINK_FIELDS = ['lrcUrl', 'mrcUrl', 'trcUrl', 'mrcurl'];
// musicInfo.js 的 filterMusicInfoList（榜单、歌曲信息）
const pruneResource = (s) => ({
  ...pick(s, ['songId', 'copyrightId', 'songName', 'album', 'albumId', 'length', ...LINK_FIELDS]),
  artists: pickList(s.artists, ['name']),
  albumImgs: pickList(s.albumImgs, ['img']),
  newRateFormats: pickList(s.newRateFormats, FORMAT_FIELDS),
});
// filterMusicInfoListV5（歌单详情）和搜索
const pruneV5 = (s) => ({
  ...pick(s, ['songId', 'copyrightId', 'songName', 'name', 'album', 'albumId', 'duration', 'img1', 'img2', 'img3', ...LINK_FIELDS]),
  singerList: pickList(s.singerList, ['name']),
  audioFormats: pickList(s.audioFormats, FORMAT_FIELDS),
});
// filterList2：推荐歌单是嵌套的 contents
const pruneColumn = (c) => (c.contents ? { contents: c.contents.map(pruneColumn) } : pick(c, ['resType', 'resId', 'txt', 'txt2', 'img']));

function shrinkMg(text, req) {
  let body;
  try {
    body = trimArrays(JSON.parse(text), 3);
  } catch {
    return text.length > 1500 ? text.slice(0, 1500) : text;
  }
  const url = req.url;
  if (url.startsWith(RESOURCE_INFO) && body.resource) body.resource = body.resource.map(pruneResource);
  if (url.includes('/querycontentbyId.do') && body.columnInfo?.contents) body.columnInfo = { contents: body.columnInfo.contents.map((c) => ({ objectInfo: pruneResource(c.objectInfo) })) };
  if (url.includes('/resource/playlist/song/') && body.data?.songList) body.data.songList = body.data.songList.map(pruneV5);
  if (url.includes('/search/searchAll') && body.songResultData?.resultList) body.songResultData.resultList = body.songResultData.resultList.map((g) => g.map(pruneV5));
  if (url.includes('/playlist-square-recommend/') && body.data?.contents) body.data.contents = body.data.contents.map(pruneColumn);
  if (url.includes('/search/hotword') && body.data?.hotwords) body.data.hotwords = body.data.hotwords.map((h) => ({ hotwordList: pickList(h.hotwordList, ['word', 'resourceType']) }));
  return JSON.stringify(body);
}

/** lx 移动版的 mg/index.js 没有接 tipSearch，直接调模块 */
const lxTipSearch = async (_s, [kw]) => (await loadLx('utils/musicSdk/mg/tipSearch.js')).default.search(kw);

/**
 * lx 的 getMusicInfos（mg/musicInfo.js）有 bug：createGetMusicInfosTask 已经返回 Promise.all(...)，
 * 外面又对这个 Promise 调了一次 Promise.all，必定抛"object is not iterable"，请求发出去但结果被丢掉。
 * 结果是 lx 里咪咕的 getPic 总是失败，搜索结果（没有 mrcUrl）的歌词也总是失败。
 * 我们的实现修正了这一处；这里用 lx 自己导出的 createHttpFetch、filterMusicInfoList 拼出修正后的版本做对照。
 */
async function lxGetMusicInfos(ids) {
  const { createHttpFetch } = await loadLx('utils/musicSdk/mg/utils/index.js');
  const { filterMusicInfoList } = await loadLx('utils/musicSdk/mg/musicInfo.js');
  const tasks = [];
  let list = ids;
  while (list.length) {
    tasks.push(list.slice(0, 100));
    if (list.length < 100) break;
    list = list.slice(100);
  }
  const data = await Promise.all(tasks.map((task) => createHttpFetch(RESOURCE_INFO, { method: 'POST', form: { resourceId: task.join('|') } }).then((d) => d.resource)));
  return filterMusicInfoList(data.flat());
}

/** lx 的 pic.js、lyric.js 换上修正后的 getMusicInfo */
const lxGetPic = (toOld) => async (_s, [m]) => (await lxGetMusicInfos([toOld(m).songmid]))[0].img;
const lxGetLyric = (toOld) => async (_s, [m]) => {
  const lyric = (await loadLx('utils/musicSdk/mg/lyric.js')).default;
  const old = toOld(m);
  const info = old.mrcUrl == null ? (await lxGetMusicInfos([old.songmid]))[0] : old;
  return lyric.getLyric(info).promise;
};

const SHORT_LINK = 'http://c.migu.cn/00bTY6?ifrom=babddaadfde4ebeda289d671ab62f236';
let shortLinkTarget = '';

const scenarios = (toOld) => [
  { name: 'search', op: 'search', args: ['夜空中最亮的星 逃跑计划', 1, 3] },
  // 造的数据不截短（音质列表超过 3 项）
  { name: 'search-mock', op: 'search', args: ['造的', 2, 5], mock: () => ({ body: JSON.stringify(SEARCH_MOCK) }), shrink: (text) => text },
  { name: 'search-empty', op: 'search', args: ['造的', 1, 5], mock: () => ({ body: JSON.stringify({ code: '000000' }) }) },
  { name: 'search-fail', op: 'search', args: ['测试', 1, 3], mock: () => ({ body: JSON.stringify({ code: '100001', info: '参数错误' }) }), rejects: true },
  { name: 'pic', op: 'getPic', args: (r) => [r.search.list[0]], run: lxGetPic(toOld) },

  { name: 'lyric-mrc', op: 'getLyric', args: [SONG], mock: lyricMock() },
  { name: 'lyric-mrc-no-trc', op: 'getLyric', args: [withUrls({ mrcUrl: `${LYRIC_BASE}mrc`, lrcUrl: `${LYRIC_BASE}lrc`, trcUrl: '' })], mock: lyricMock() },
  { name: 'lyric-mrc-short', op: 'getLyric', args: [withUrls({ mrcUrl: `${LYRIC_BASE}short` })], mock: lyricMock() },
  { name: 'lyric-lrc', op: 'getLyric', args: [withUrls({ mrcUrl: '', lrcUrl: `${LYRIC_BASE}lrc`, trcUrl: `${LYRIC_BASE}trc` })], mock: lyricMock() },
  { name: 'lyric-none', op: 'getLyric', args: [withUrls({ mrcUrl: '', lrcUrl: '' })], rejects: true },
  // 歌曲信息里没有歌词地址（mrcUrl 为空）时先查一次歌曲信息
  {
    name: 'lyric-lookup',
    op: 'getLyric',
    args: [withUrls({})],
    run: lxGetLyric(toOld),
    mock: (req) => (req.url === RESOURCE_INFO ? { body: JSON.stringify(RESOURCE_MOCK) } : lyricMock()(req)),
  },
  { name: 'lyric-404', op: 'getLyric', args: [SONG], mock: lyricMock({ mrc: { statusCode: 404, body: '' } }), rejects: true },
  { name: 'lyric-500', op: 'getLyric', args: [SONG], mock: lyricMock({ trc: { statusCode: 500, body: '' } }), rejects: true },

  { name: 'boards', op: 'leaderboard.getBoards' },
  { name: 'board-list', op: 'leaderboard.getList', args: ['27553319', 1] },
  { name: 'pic-board', op: 'getPic', args: (r) => [r['board-list'].list[0]], run: lxGetPic(toOld) },
  { name: 'board-fail', op: 'leaderboard.getList', args: ['27553319', 1], mock: () => ({ body: JSON.stringify({ code: '200001' }) }), rejects: true },

  { name: 'sorts', op: 'songlist.sorts' },
  { name: 'tags', op: 'songlist.getTags' },
  { name: 'list-recommend', op: 'songlist.getList', args: ['15127315', null, 1] },
  { name: 'list-tag', op: 'songlist.getList', args: (r) => ['15127315', r.tags.tags[0].list[0].id, 2] },
  { name: 'list-fail', op: 'songlist.getList', args: ['15127315', null, 1], mock: () => ({ body: JSON.stringify({ code: '999999' }) }), rejects: true },

  // lx 按歌单 id 缓存歌单信息，各场景用不同的歌单
  { name: 'detail-id', op: 'songlist.getDetail', args: (r) => [r['list-recommend'].list[0].id, 1] },
  { name: 'detail-v5-link', op: 'songlist.getDetail', args: (r) => [`https://music.migu.cn/v5/#/playlist?playlistId=${r['list-recommend'].list[1].id}`, 2] },
  { name: 'detail-h5-link', op: 'songlist.getDetail', args: (r) => [`https://h5.nf.migu.cn/app/v4/p/share/playlist/index.html?id=${r['list-tag'].list[0].id}&channel=0146921`, 1] },
  // 网页版链接 /playlist/123 被前一个分支截走，取不到 id（lx 的行为）
  { name: 'detail-web-link', op: 'songlist.getDetail', args: ['https://music.migu.cn/v3/music/playlist/161044573?page=1', 1], rejects: true },
  // 短链：请求一次，按跳转后的地址解析。跳转目标用前面场景的歌单（args 先于 mock 求值）
  {
    name: 'detail-short-link',
    op: 'songlist.getDetail',
    args: (r) => {
      shortLinkTarget = `https://h5.nf.migu.cn/app/v4/p/share/playlist/index.html?id=${r['list-tag'].list[1].id}&channel=0146921`;
      return [SHORT_LINK, 1];
    },
    mock: (req) => (req.url === SHORT_LINK ? { body: '<html></html>', url: shortLinkTarget } : undefined),
  },
  { name: 'detail-short-no-redirect', op: 'songlist.getDetail', args: ['http://c.migu.cn/nothing', 1], mock: (req) => (req.url.startsWith('http://c.migu.cn/') ? { body: 'x' } : undefined), rejects: true },
  // 跳转后只有查询参数变了，不算跳转
  {
    name: 'detail-short-query-only',
    op: 'songlist.getDetail',
    args: ['http://c.migu.cn/q?x=1', 1],
    mock: (req) => (req.url.startsWith('http://c.migu.cn/') ? { body: 'x', url: 'http://c.migu.cn/q?x=2' } : undefined),
    rejects: true,
  },
  { name: 'detail-short-404', op: 'songlist.getDetail', args: ['http://c.migu.cn/404', 1], mock: (req) => (req.url.startsWith('http://c.migu.cn/') ? { statusCode: 404, body: 'x' } : undefined), rejects: true },
  {
    name: 'detail-fail',
    op: 'songlist.getDetail',
    args: ['123', 1],
    mock: (req) => (req.url.includes('/resource/playlist/song/') ? { body: JSON.stringify({ code: '999999' }) } : { body: JSON.stringify({ code: '000000', data: { title: 't', imgItem: {}, opNumItem: { playNum: 1 } } }) }),
    rejects: true,
  },

  { name: 'hot', op: 'hotSearch' },
  // 热搜里只留歌曲，别的类型（歌手、专辑）去掉
  {
    name: 'hot-mock',
    op: 'hotSearch',
    mock: () => ({ body: JSON.stringify({ code: '000000', data: { hotwords: [{ hotwordList: [{ word: '歌', resourceType: 'song' }, { word: '歌手', resourceType: 'singer' }, { word: '歌2', resourceType: 'song' }] }, { hotwordList: [{ word: '别组', resourceType: 'song' }] }] } }) }),
  },
  // 联想接口 music.migu.cn/v3/api/search/suggest 已下线（跳转到 v5 首页），lx 重试 3 次后失败
  { name: 'tip', op: 'tipSearch', args: ['周杰伦'], run: lxTipSearch, rejects: true },
  // 接口还在时的格式：返回 data.songs
  {
    name: 'tip-mock',
    op: 'tipSearch',
    args: ['测试'],
    run: lxTipSearch,
    mock: () => ({ body: JSON.stringify({ code: '000000', data: { songs: [{ name: '歌一', singerName: '甲' }, { name: '歌二', singerName: '乙' }] } }) }),
  },
];

export default ({ toOld }) => scenarios(toOld).map((sc) => ({ shrink: shrinkMg, ...sc }));
