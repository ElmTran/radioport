/**
 * 网易云音乐的录制场景。说明见 ../gen.mjs，写法参考 kw.mjs。
 * weapi 的 secretKey 来自 Math.random，录制和回放时都固定成 harness 的 RANDOM，所以请求体能逐字节比较。
 * 歌词用自编文字走 mock。
 */
import { loadLx, trimArrays } from '../harness.mjs';
import { normalizers } from '../normalize.mjs';

// ---------------------------------------------------------------- 歌词

// yrc 每行是 [行开始,行时长]，每个字前面是 (绝对开始,时长,0)；JSON 行是作词作曲之类的信息
const YRC = [
  '{"t":0,"c":[{"tx":"作词: "},{"tx":"测试词作者"}]}',
  '{"t":1000,"c":[{"tx":"作曲: "},{"tx":"测试曲作者"}]}',
  '{"t":',
  '[2000,1500](2000,300,0)测(2300,400,0)试(2700,800,0)行',
  // 字的开始早于行开始时按 0 算
  '[3500,2000](3400,600,0)第(4000,500,0)二(4500,1000,0)行',
  '[offset:0]',
  '[5500,1000]没有逐字时间',
  '[59950,1000](59950,500,0)整(60450,500,0)分',
  '[61000,1000](61000,600,0)Hello (61600,400,0)world',
].join('\n');

// 翻译和原文时间相差不到 100ms 就换成原文的时间标签；对不上的行丢掉，但不影响后面的行
const YTLRC = [
  '{"t":0,"c":[{"tx":"译者: "},{"tx":"测试"}]}',
  '[00:02.000]Test line',
  '[00:03.450]Line two',
  '[00:30.000]Unmatched',
  '[00:59.950]Whole minute',
  '[01:01.05]Hello world',
].join('\n');

const YROMA = ['[00:02.000]ce shi hang', '[00:03.500]di er hang', '[00:05.500]   ', '[01:01.000]he lou'].join('\n');

// 没有 yrc 的歌：分隔毫秒用冒号的时间标签要改成点（lx issue #370）
const LRC_COLON = ['[00:01:50]第一行', '[00:03:00]第二行'].join('\n');
const TLRC_COLON = ['[00:01:50]Line one', '[00:03:00]Line two'].join('\n');
const RLRC_COLON = ['[00:01:500]di yi hang', '[00:03.000]di er hang'].join('\n');

// 只有两位小数的歌词：JSON 行转出来的时间也用两位
const LRC_PAD2 = ['{"t":1234,"c":[{"tx":"作词: "},{"tx":"测试"}]}', '[00:02.50]两位小数', '[00:04.00]第二行'].join('\n');

const lyricResp = (body) => () => ({ body: JSON.stringify({ code: 200, ...body }) });

const SONG = {
  id: 'wy_1',
  name: '测试',
  singer: '测试',
  source: 'wy',
  interval: '03:00',
  meta: { songId: 1, albumName: '', picUrl: null, qualitys: [], _qualitys: {}, albumId: 0 },
};

// ---------------------------------------------------------------- 截短

/** 按 JSON 截短；fn 返回 undefined 时走默认的每个数组留 3 个 */
const json = (fn) => (text, req) => {
  try {
    const v = JSON.parse(text);
    return JSON.stringify(fn(v, req) ?? trimArrays(v, 3));
  } catch {
    return '';
  }
};

// 分类标签按分类分组，截短时每类留两个，否则有的分类会变空
const shrinkCatalogue = json((v, req) => {
  if (!req.url.includes('/playlist/catalogue')) return undefined;
  const count = {};
  const sub = v.sub.filter((s) => (count[s.category] = (count[s.category] ?? 0) + 1) <= 2);
  return { ...v, sub };
});

// 大歌单 trackIds 比 tracks 多：只给 3 首详情、5 个 id，lx 就会用 id 再批量查一次歌曲详情
const shrinkBigList = json((v, req) => {
  if (!req.url.includes('/api/linux/forward')) return undefined;
  const out = trimArrays(v, 3);
  out.playlist.trackIds = v.playlist.trackIds.slice(0, 5).map((t) => trimArrays(t, 3));
  return out;
});

const tipSearch = (await loadLx('utils/musicSdk/wy/tipSearch.js')).default;
const fail = (body) => () => ({ body: JSON.stringify(body) });

export default ({ toNew }) => {
  const norm = normalizers(toNew);
  // lx 的 wy 搜索返回的 limit 总是 30（this.limit），不管传进来的是多少；我们返回实际的 limit
  const searchNormalize = (o, args) => ({ ...norm.search(o, args), limit: args[2] });
  return [
    { name: 'search', op: 'search', args: ['富士山下 陈奕迅', 1, 3], normalize: searchNormalize },
    {
      name: 'search-page2',
      op: 'search',
      args: ['周杰伦', 2, 30],
      // 界面请求 30 首，按接口上限 20 首向 lx 取第二页，验证不会跳过第 21–30 首。
      run: (s, [keyword, page]) => s.musicSearch.search(keyword, page, 20),
      normalize: (o, [keyword, page]) => searchNormalize(o, [keyword, page, 20]),
    },
    { name: 'search-fail', op: 'search', args: ['周杰伦', 1, 3], mock: fail({ code: 400 }), rejects: true },
    { name: 'pic', op: 'getPic', args: (r) => [r.search.list[0]] },
    { name: 'pic-fail', op: 'getPic', args: [SONG], mock: fail({ code: 200, songs: [] }), rejects: true },

    {
      name: 'lyric-yrc',
      op: 'getLyric',
      args: [SONG],
      mock: lyricResp({ lrc: { lyric: '[00:02.00]测试行' }, yrc: { lyric: YRC }, ytlrc: { lyric: YTLRC }, yromalrc: { lyric: YROMA } }),
    },
    { name: 'lyric-colon', op: 'getLyric', args: [SONG], mock: lyricResp({ lrc: { lyric: LRC_COLON }, tlyric: { lyric: TLRC_COLON }, romalrc: { lyric: RLRC_COLON } }) },
    // 只有原文的时间标签要改时，翻译和罗马音跟着改
    { name: 'lyric-colon-lrc-only', op: 'getLyric', args: [SONG], mock: lyricResp({ lrc: { lyric: LRC_COLON }, romalrc: { lyric: RLRC_COLON } }) },
    { name: 'lyric-pad2', op: 'getLyric', args: [SONG], mock: lyricResp({ lrc: { lyric: LRC_PAD2 }, tlyric: { lyric: '' } }) },
    { name: 'lyric-no-lrc', op: 'getLyric', args: [SONG], mock: lyricResp({ yrc: { lyric: YRC } }), rejects: true },
    { name: 'lyric-blank', op: 'getLyric', args: [SONG], mock: lyricResp({ lrc: { lyric: ' \n ' } }), rejects: true },
    { name: 'lyric-fail', op: 'getLyric', args: [SONG], mock: fail({ code: 404 }), rejects: true },

    { name: 'boards', op: 'leaderboard.getBoards' },
    { name: 'board-list', op: 'leaderboard.getList', args: ['19723756', 1] },
    // 网络错误和内容不对都会重试，最多 6 次
    { name: 'board-list-fail', op: 'leaderboard.getList', args: ['3778678', 1], mock: fail({ code: 500 }), rejects: true },
    {
      name: 'board-list-detail-fail',
      op: 'leaderboard.getList',
      args: ['3778678', 1],
      mock: (req) => ({ body: JSON.stringify(req.url.includes('/v3/playlist/detail') ? { code: 200, playlist: { trackIds: [{ id: 1 }, { id: 2 }] } } : { code: 500 }) }),
      rejects: true,
    },

    { name: 'sorts', op: 'songlist.sorts' },
    { name: 'tags', op: 'songlist.getTags', shrink: shrinkCatalogue },
    { name: 'list-all', op: 'songlist.getList', args: ['hot', null, 1] },
    { name: 'list-tag', op: 'songlist.getList', args: (r) => ['hot', r.tags.tags[1].list[0].id, 2] },
    { name: 'list-fail', op: 'songlist.getList', args: ['hot', null, 1], mock: fail({ code: 500 }), rejects: true },
    { name: 'detail', op: 'songlist.getDetail', args: (r) => [r['list-all'].list[0].id, 1] },
    { name: 'detail-big', op: 'songlist.getDetail', args: (r) => [r['list-all'].list[1].id, 1], shrink: shrinkBigList },
    { name: 'detail-big-page2', op: 'songlist.getDetail', args: (r) => [r['list-all'].list[1].id, 2], shrink: shrinkBigList },
    // 链接解析只看发出去的请求，接口让它失败，fixture 小一些
    { name: 'detail-link', op: 'songlist.getDetail', args: ['https://music.163.com/#/playlist?id=3778678&userid=1', 1], mock: fail({ code: 500 }), rejects: true },
    { name: 'detail-link2', op: 'songlist.getDetail', args: ['https://y.music.163.com/m/playlist/3778678/1/share', 1], mock: fail({ code: 500 }), rejects: true },
    // 两种链接都不像时先打开链接看跳转后的地址；还是不像，lx 就把整个地址当 id（接口会失败，只看请求）
    {
      name: 'detail-unknown-link',
      op: 'songlist.getDetail',
      args: ['https://music.163.com/playlist/3778678', 1],
      mock: (req) => ({ body: req.url.includes('/api/linux/forward') ? JSON.stringify({ code: 400 }) : '' }),
      rejects: true,
    },
    { name: 'detail-fail', op: 'songlist.getDetail', args: ['3778678', 1], mock: fail({ code: 500 }), rejects: true },
    {
      name: 'detail-big-fail',
      op: 'songlist.getDetail',
      args: ['3778678', 1],
      mock: (req) => ({
        body: JSON.stringify(
          req.url.includes('/api/linux/forward')
            ? { code: 200, playlist: { trackIds: [{ id: 1 }, { id: 2 }], tracks: [], name: 'x', creator: {} }, privileges: [] }
            : { code: 500 },
        ),
      }),
      rejects: true,
    },

    { name: 'hot', op: 'hotSearch' },
    { name: 'hot-fail', op: 'hotSearch', mock: fail({ code: 500 }), rejects: true },
    // lx 的 wy/index.js 没挂 tipSearch（注释掉了），模块本身还能用，直接调
    { name: 'tip', op: 'tipSearch', args: ['周杰伦'], run: (_s, [kw]) => tipSearch.search(kw) },
    { name: 'tip-fail', op: 'tipSearch', args: ['周杰伦'], run: (_s, [kw]) => tipSearch.search(kw), mock: fail({ code: 400 }), rejects: true },

    // 链接后面用 ### 带上 MUSIC_U，lx 会记住这个 Cookie，之后的歌单请求都带着它。
    // 放在最后，免得影响前面的场景
    {
      name: 'detail-cookie',
      op: 'songlist.getDetail',
      args: ['https://music.163.com/#/playlist?id=3778678###testtoken', 1],
      mock: fail({ code: 401 }),
      rejects: true,
    },
    { name: 'detail-cookie-kept', op: 'songlist.getDetail', args: ['3778678', 1], mock: fail({ code: 401 }), rejects: true },
  ];
};
