/**
 * 酷狗的录制场景。说明见 ../gen.mjs。
 * 歌词用自编文字走 mock，不把真实歌词提交进 git。
 *
 * 歌单链接的分支很多（lx kg/songList.js 的 getUserListDetail），能拿到真实链接的走真实网络；
 * 分享码（chain）、酷狗码这些拿不到真实数据的，用 mock 造平台响应，后续请求尽量还走真实网络。
 */
import { Buffer } from 'node:buffer';
import zlib from 'node:zlib';

import { loadLx, trimArrays } from '../harness.mjs';

// ---------------------------------------------------------------- 歌词

const KRC_KEY = Buffer.from([0x40, 0x47, 0x61, 0x77, 0x5e, 0x32, 0x74, 0x47, 0x51, 0x36, 0x31, 0x2d, 0xce, 0xd2, 0x6e, 0x69]);

/** 按酷狗的格式加密 krc：'krc1' + (zlib(文本) xor 密钥)，整体 base64 */
function encodeKrc(text) {
  const z = zlib.deflateSync(Buffer.from(text));
  const x = Buffer.from(z.map((b, i) => b ^ KRC_KEY[i % 16]));
  return Buffer.concat([Buffer.from('krc1'), x]).toString('base64');
}

const b64 = (s) => Buffer.from(s).toString('base64');

// krc 的 language 标签：type 0 是罗马音（逐字数组），type 1 是翻译。
// 罗马音比歌词多一行、翻译少一行，覆盖 lx 对行数不齐的处理
const LANGUAGE = b64(
  JSON.stringify({
    content: [
      { language: 0, type: 0, lyricContent: [['di ', 'yi ', 'ju'], ['di ', 'er ', 'ju'], ['di ', 'san'], ['duo ', 'yu']] },
      { language: 0, type: 1, lyricContent: [['第一句的翻译 &amp; 注'], ['第二句的翻译']] },
    ],
    version: 1,
  }),
);

const KRC = [
  '\ufeff[id:$00000000]',
  '[ar:测试歌手]',
  '[ti:测试 &amp; 歌]',
  '[by:]',
  '[hash:ABCDEF]',
  '[total:185000]',
  '[offset:0]',
  `[language:${LANGUAGE}]`,
  '[1000,1000]<0,300,0>第<300,400,0>一<700,300,0>句',
  '[3500,1500]<0,500,0>第<500,500,0>二<1000,500,0>&amp;',
  '[65432,2000]<0,1000,0>第<1000,1000,0>三',
].join('\r\n');

// 没有 [id:] 头、没有 language 标签，时间过一小时
const KRC_PLAIN = ['[ti:没有翻译]', '[1000,500]<0,250,0>只<250,250,0>有', '[3723004,800]<0,800,0>原文'].join('\n');

// lrc 带 BOM：lx 用 Buffer 解码，BOM 会保留
const LRC = ['\ufeff[ti:普通歌词 &amp;]', '[00:01.00]普通一行', '[00:02.50]第二行'].join('\n');

const SONG = {
  id: '1_ABCDEF',
  name: '测试 歌',
  singer: '测试',
  source: 'kg',
  interval: '03:05',
  meta: { songId: 1, albumName: '', picUrl: null, qualitys: [], _qualitys: {}, albumId: '', hash: 'ABCDEF' },
};
const SONG_NO_INTERVAL = { ...SONG, interval: null };

const LYRIC_SEARCH = 'http://lyrics.kugou.com/search?';
const LYRIC_DOWNLOAD = 'http://lyrics.kugou.com/download?';

/** 歌词的两步请求：search 给候选，download 给内容 */
const lyricMock = (candidates, download) => (req) => {
  if (req.url.startsWith(LYRIC_SEARCH)) return { body: JSON.stringify({ status: 200, candidates }) };
  if (req.url.startsWith(LYRIC_DOWNLOAD)) return { body: JSON.stringify(download) };
  return undefined;
};
const KRC_CANDIDATE = { id: '12345', accesskey: 'ACCESSKEY', krctype: 1, contenttype: 0 };
const LRC_CANDIDATE = { id: '23456', accesskey: 'KEY2', krctype: 1, contenttype: 1 };

// ---------------------------------------------------------------- 歌单

// ---------------------------------------------------------------- 截短
//
// 酷狗的歌曲对象字段很多（一首 3KB），只截数组不够。下面按接口只留 lx 会读的字段：
// 我们的实现如果读了别的字段，拿到的是 undefined，结果就和 lx 不一样，回放照样能发现。

const pick = (o, keys) => (o == null ? o : Object.fromEntries(keys.filter((k) => o[k] !== undefined).map((k) => [k, o[k]])));

const SEARCH_FIELDS = ['Audioid', 'FileHash', 'FileSize', 'HQFileHash', 'HQFileSize', 'SQFileHash', 'SQFileSize', 'ResFileHash', 'ResFileSize', 'Singers', 'OriSongName', 'Suffix', 'AlbumName', 'AlbumID', 'Duration'];
const pruneSearchItem = (item) => ({ ...pick(item, SEARCH_FIELDS), Grp: item.Grp?.map((g) => pick(g, SEARCH_FIELDS)) });

const AUDIO_FIELDS = ['audio_id', 'hash', 'filesize', 'hash_320', 'filesize_320', 'hash_flac', 'filesize_flac', 'hash_high', 'filesize_high', 'timelength'];
const pruneAudio = (s) => s && { ...pick(s, ['author_name', 'songname']), album_info: pick(s.album_info, ['album_id', 'album_name']), audio_info: pick(s.audio_info, AUDIO_FIELDS) };

const RANK_FIELDS = ['filesize', 'hash', '320filesize', '320hash', 'sqfilesize', 'sqhash', 'filesize_high', 'hash_high', 'authors', 'songname', 'remark', 'album_id', 'audio_id', 'duration'];
const SPECIAL_FIELDS = ['total_play_count', 'play_count', 'specialid', 'nickname', 'specialname', 'publish_time', 'publishtime', 'img', 'imgurl', 'songcount', 'intro'];
const SPECIAL_API = 'http://www2.kugou.kugou.com/yueku/v9/special/getSpecial?';

/** 精选集网页（special/single/xxx.html）有 90KB，只留 lx 会解析的三段：简介 div、global = {...} 块、global.data */
function shrinkSpecialHtml(text, data) {
  const prefix = '<div class="pc_specail_text pc_singer_tab_content" id="specailIntroduceWrap">';
  const desc = text.indexOf(prefix);
  const descHtml = desc < 0 ? '' : text.slice(desc, text.indexOf('</div>', desc) + 6);
  const global = /var global = {[\s\S]+?};/.exec(text)?.[0] ?? '';
  // lx 只读 hash；补一个重复项，覆盖按 hash 去重
  const list = JSON.parse(data).slice(0, 3).map((s) => pick(s, ['hash', 'songname']));
  if (list.length) list.push(list[0]);
  return `<html>\n${descHtml}\n<script>\n${global}\n\tglobal.data = ${JSON.stringify(list)};\n</script>\n</html>`;
}

function shrinkKg(text, req) {
  const special = /global\.data = (\[.+\]);/.exec(text);
  if (special) return shrinkSpecialHtml(text, special[1]);
  let body;
  try {
    body = trimArrays(JSON.parse(text), 3);
  } catch {
    // 其余网页只留前面一段：lx 只看里面有没有 global_collection_id、跳转地址
    return text.length > 1500 ? text.slice(0, 1500) : text;
  }
  if (req.url.startsWith('https://songsearch.kugou.com/') && body.data?.lists) body.data.lists = body.data.lists.map(pruneSearchItem);
  if (req.url.startsWith('http://gateway.kugou.com/v2/album_audio/audio') && Array.isArray(body.data)) body.data = body.data.map((g) => (Array.isArray(g) ? g.map(pruneAudio) : g));
  if (/^https?:\/\/pubsongscdn\.(tx\.)?kugou\.com\//.test(req.url) && body.data?.info) body.data.info = body.data.info.map((s) => pick(s, ['hash', 'name']));
  if (req.url.startsWith('http://media.store.kugou.com/') && Array.isArray(body.data)) body.data = body.data.map((d) => ({ info: pick(d.info, ['image', 'imgsize']) }));
  if (req.url.startsWith('http://mobilecdnbj.kugou.com/api/v3/rank/song') && body.data?.info) body.data.info = body.data.info.map((s) => pick(s, RANK_FIELDS));
  if (req.url.startsWith(SPECIAL_API) && body.special_db) body.special_db = body.special_db.map((s) => pick(s, SPECIAL_FIELDS));
  if (req.url.startsWith('http://everydayrec.service.kugou.com/') && body.data?.special_list) body.data.special_list = body.data.special_list.map((s) => pick(s, SPECIAL_FIELDS));
  return JSON.stringify(body);
}

/** 歌单列表的分页信息和标签是同一个接口，列表场景只用到 params */
function shrinkListInfo(text, req) {
  const out = shrinkKg(text, req);
  if (!req.url.startsWith(`${SPECIAL_API}is_smarty=1`)) return out;
  const body = JSON.parse(out);
  if (body.data) body.data = { params: body.data.params };
  return JSON.stringify(body);
}

const ok = (data) => ({ body: JSON.stringify({ status: 1, error_code: 0, data }) });

// 搜索结果里的真实 hash，造的平台响应用它们，后面的歌曲信息请求就能走真实网络
const HASHES = ['0433F1A94FA162B20FB8AE576A951D6B', '9269469CF6925F4CB3F3B46521A0143B', '61E2F95059D611D7D18CD73524936E69'];
// HASHES[0] 那首歌的 320k hash：两个 hash 查出同一首歌，要按 audio_id 去重
const HASH_320 = '4C2A1E8AB2FA1AA0A55B8C05CFBF7152';
const GCID = 'collection_3_1049244401_2005_0';
const FAKE_CHAIN = '8YTcJ4FBhV2';

/** 造的搜索结果：实体要解两次（lx 的歌手名解了两次）、音质大小为 0、重复项、Grp 里的版本 */
const searchItem = (id, hash, extra) => ({
  Audioid: id,
  FileHash: hash,
  FileSize: 3000000,
  HQFileHash: `${hash}320`,
  HQFileSize: 0,
  SQFileHash: `${hash}SQ`,
  SQFileSize: 30000000,
  ResFileHash: '',
  ResFileSize: 0,
  Singers: [{ name: 'A &amp;amp; B' }, { name: '' }, { name: 'C&#39;D' }],
  OriSongName: '歌名 &lt;1&gt;',
  Suffix: '',
  AlbumName: '专辑 &quot;X&quot;',
  AlbumID: '',
  Duration: 0,
  Grp: [],
  ...extra,
});
const SEARCH_MOCK = {
  error_code: 0,
  data: {
    total: '12',
    lists: [
      searchItem(1, 'H1', { Suffix: '(Live)', Grp: [searchItem(2, 'H2', {})] }),
      searchItem(1, 'H1', { OriSongName: '重复' }),
      searchItem(1, 'H1B', { Duration: 3725, Singers: 'not array &amp;amp;' }),
    ],
  },
};

const KUGOU_CODE = 'http://t.kugou.com/command/';
const codeMock = (info, list) => (req) => (req.url === KUGOU_CODE ? ok({ info, list }) : undefined);

const TRANSFER = 'http://m.kugou.com/schain/transfer?';
// lx 按分享码缓存分享页（songList.js 的 cache），同一进程里不同场景要用不同的分享码
const CHAIN_A = 'ChainA1';
const CHAIN_B = 'ChainB2';
const sharePage = (chain) => `https://m.kugou.com/share/?chain=${chain}&id=${chain}`;
const pcSharePage = (chain) => `http://www.kugou.com/share/${chain}.html`;
const phpParamPage = () => ({ body: `<script>var phpParam = ${JSON.stringify(PHP_PARAM)};</script>` });
const PHP_PARAM = { specialname: '分享的歌单 &amp; 名', imgurl: 'http://imge.kugou.com/{size}/share.jpg', nickname: '分享者' };

/** lx 移动版的 kg/index.js 没有接 tipSearch，直接调模块 */
const lxTipSearch = async (_s, [kw]) => (await loadLx('utils/musicSdk/kg/tipSearch.js')).default.search(kw);

const scenarios = [
  { name: 'search', op: 'search', args: ['富士山下 陈奕迅', 1, 3] },
  { name: 'search-entity', op: 'search', args: ['R&B', 2, 2] },
  { name: 'search-mock', op: 'search', args: ['造的', 1, 3], mock: () => ({ body: JSON.stringify(SEARCH_MOCK) }) },
  { name: 'search-fail', op: 'search', args: ['测试', 1, 3], mock: () => ({ body: JSON.stringify({ error_code: 1 }) }), rejects: true },
  { name: 'pic', op: 'getPic', args: (r) => [r.search.list[0]] },
  { name: 'pic-fail', op: 'getPic', args: [SONG], mock: () => ({ body: JSON.stringify({ error_code: 20010 }) }), rejects: true },

  { name: 'lyric-krc', op: 'getLyric', args: [SONG], mock: lyricMock([KRC_CANDIDATE], { fmt: 'krc', content: encodeKrc(KRC) }) },
  { name: 'lyric-krc-plain', op: 'getLyric', args: [SONG_NO_INTERVAL], mock: lyricMock([KRC_CANDIDATE], { fmt: 'krc', content: encodeKrc(KRC_PLAIN) }) },
  { name: 'lyric-lrc', op: 'getLyric', args: [SONG], mock: lyricMock([LRC_CANDIDATE], { fmt: 'lrc', content: b64(LRC) }) },
  { name: 'lyric-none', op: 'getLyric', args: [SONG], mock: lyricMock([], {}), rejects: true },
  { name: 'lyric-bad-fmt', op: 'getLyric', args: [SONG], mock: lyricMock([KRC_CANDIDATE], { fmt: 'qrc', content: '' }), rejects: true },
  { name: 'lyric-search-500', op: 'getLyric', args: [SONG], mock: () => ({ statusCode: 500, body: '' }), rejects: true },

  { name: 'boards', op: 'leaderboard.getBoards' },
  { name: 'board-list', op: 'leaderboard.getList', args: ['8888', 1] },
  { name: 'board-list-p2', op: 'leaderboard.getList', args: ['6666', 2] },
  { name: 'board-fail', op: 'leaderboard.getList', args: ['8888', 1], mock: () => ({ body: JSON.stringify({ errcode: 1 }) }), rejects: true },

  { name: 'sorts', op: 'songlist.sorts' },
  { name: 'tags', op: 'songlist.getTags' },
  // lx 按标签缓存分页信息（只记最近一次的 tagId），相邻两个场景的 tagId 不能相同
  { name: 'list-recommend', op: 'songlist.getList', args: ['5', null, 1], shrink: shrinkListInfo },
  { name: 'list-tag', op: 'songlist.getList', args: (r) => ['6', r.tags.tags[0].list[0].id, 1], shrink: shrinkListInfo },
  // 推荐歌单只在第一页出现
  { name: 'list-recommend-p2', op: 'songlist.getList', args: ['5', null, 2], shrink: shrinkListInfo },
  { name: 'list-tag-rise', op: 'songlist.getList', args: (r) => ['8', r.tags.tags[1].list[0].id, 1], shrink: shrinkListInfo },
  { name: 'list-new-p2', op: 'songlist.getList', args: ['7', null, 2], shrink: shrinkListInfo },

  { name: 'detail-id', op: 'songlist.getDetail', args: (r) => [r['list-recommend'].list[0].id, 1] },
  { name: 'detail-special-link', op: 'songlist.getDetail', args: ['https://www.kugou.com/yy/special/single/3339907.html', 1] },
  { name: 'detail-gcid', op: 'songlist.getDetail', args: ['https://www.kugou.com/songlist/gcid_3zjy761gz1maz03e/?src_cid=x#hash', 1] },
  { name: 'detail-gcid-param', op: 'songlist.getDetail', args: [`复制这段描述 https://m3ws.kugou.com/share/index.php?global_collection_id=${GCID}&uid=1`, 1] },
  // 超过 300 首分页取（歌单信息是造的，分页请求走真实网络）
  {
    name: 'detail-gcid-pages',
    op: 'songlist.getDetail',
    args: [`https://m3ws.kugou.com/share/index.php?global_collection_id=${GCID}`, 1],
    mock: (req) => (req.url.startsWith('https://mobiles.kugou.com/api/v5/special/info_v2?') ? ok({ specialname: '大歌单', songcount: 650, imgurl: 'http://imge.kugou.com/{size}/big.jpg', playcount: 123456789, nickname: '收藏者', intro: '简介' }) : undefined),
  },
  // 收藏歌单的分页接口没有数据：lx 只试 2 次
  {
    name: 'detail-gcid-page-bad',
    op: 'songlist.getDetail',
    args: [`https://m3ws.kugou.com/share/index.php?global_collection_id=${GCID}&x=1`, 1],
    mock: (req) => (req.url.startsWith('http://pubsongscdn.tx.kugou.com/') ? { body: JSON.stringify({ error_code: 0, data: {} }) } : undefined),
    rejects: true,
  },
  // 分享码是假的，平台报参数错误，lx 重试后失败
  { name: 'detail-gcid-chain-bad', op: 'songlist.getDetail', args: [`https://m.kugou.com/share/zlist.html?listid=2005&type=0&global_collection_id=${GCID}&chain=${FAKE_CHAIN}`, 1], rejects: true },
  { name: 'detail-chain-bad', op: 'songlist.getDetail', args: [`https://m.kugou.com/share/?chain=${FAKE_CHAIN}&id=${FAKE_CHAIN}`, 1], rejects: true },
  { name: 'detail-zlist-bad', op: 'songlist.getDetail', args: ['https://m3ws.kugou.com/share/zlist.html?listid=2005&uid=1049244401&type=0&share_type=collect', 1], rejects: true },
  // 短链跳转到带 chain 的地址
  { name: 'detail-redirect-chain', op: 'songlist.getDetail', args: [`https://t1.kugou.com/song.html?id=${FAKE_CHAIN}`, 1], rejects: true },
  // 跳转后的网页里没有 global_collection_id，lx 把整页当 id，超长报错
  { name: 'detail-redirect-page', op: 'songlist.getDetail', args: ['https://m.kugou.com/plist/list/5634714', 1], rejects: true },
  { name: 'detail-code-bad', op: 'songlist.getDetail', args: ['12345678', 1], rejects: true },
  // songList.js 的 createHttp 严格比较：error_code 是 null 时不看 errcode，算失败
  {
    name: 'detail-code-null-code',
    op: 'songlist.getDetail',
    args: ['10005', 1],
    mock: (req) => (req.url === KUGOU_CODE ? { body: JSON.stringify({ status: 1, error_code: null, errcode: 0, data: { info: { type: 1 } } }) } : undefined),
    rejects: true,
  },
  // 三个错误码字段都没有，也算失败
  {
    name: 'detail-code-no-code',
    op: 'songlist.getDetail',
    args: ['10006', 1],
    mock: (req) => (req.url === KUGOU_CODE ? { body: JSON.stringify({ status: 1, data: { info: { type: 1 } } }) } : undefined),
    rejects: true,
  },
  // 链接请求 4xx：整个解析过程重来，共 4 次
  { name: 'detail-link-404', op: 'songlist.getDetail', args: ['https://m.kugou.com/nothing/here', 1], mock: () => ({ statusCode: 404, body: 'not found' }), rejects: true },

  // 酷狗码：type 2 的歌单有 global_collection_id 时走收藏歌单接口，没有时走精选集网页
  { name: 'detail-code-gcid', op: 'songlist.getDetail', args: ['10001', 1], mock: codeMock({ type: 2, id: 3339907, global_collection_id: GCID, name: '酷狗码', count: 30 }) },
  { name: 'detail-code-special', op: 'songlist.getDetail', args: ['10002', 1], mock: codeMock({ type: 2, id: 5634714 }) },
  {
    name: 'detail-code-user',
    op: 'songlist.getDetail',
    args: ['10003', 1],
    mock: (req) => {
      if (req.url === KUGOU_CODE) return ok({ info: { type: 4, id: 77, userid: 88, count: 3, name: '酷狗码 &amp; 列表', img_size: 'http://imge.kugou.com/{size}/code.jpg', username: '用户' } });
      if (req.url === 'http://www2.kugou.kugou.com/apps/kucodeAndShare/app/') return ok([{ hash: HASHES[0] }, { hash: HASHES[1] }, { hash: HASHES[0] }]);
      return undefined;
    },
  },
  { name: 'detail-code-list', op: 'songlist.getDetail', args: ['10004', 1], mock: codeMock({ type: 1, id: 1, count: 2, name: '单曲', img: 'http://imge.kugou.com/code2.jpg' }, [{ hash: HASHES[2] }, { hash: HASHES[1] }]) },

  // 分享码（chain）：transfer 直接给歌曲
  {
    name: 'detail-chain-list',
    op: 'songlist.getDetail',
    args: [`https://m.kugou.com/share/song.html?chain=${FAKE_CHAIN}&from=x`, 1],
    mock: (req) => (req.url.startsWith(TRANSFER) ? ok({ list: [{ hash: HASHES[0] }, { hash: HASHES[2] }, { hash: HASH_320 }], info: { name: '分享', img: 'http://imge.kugou.com/c.jpg', username: '分享者' } }) : undefined),
  },
  // transfer 只给 global_collection_id：先试 m3ws 接口（假分享码会失败），失败后走收藏歌单接口
  {
    name: 'detail-chain-gcid',
    op: 'songlist.getDetail',
    args: [`https://m.kugou.com/share/${FAKE_CHAIN}.html`, 1],
    mock: (req) => (req.url.startsWith(TRANSFER) ? ok({ global_collection_id: GCID }) : undefined),
  },
  // transfer 只给歌单 id：分享页拿信息，签名接口拿歌曲
  {
    name: 'detail-chain-id',
    op: 'songlist.getDetail',
    args: [`https://m.kugou.com/share/?chain=${CHAIN_A}`, 1],
    mock: (req) => {
      if (req.url.startsWith(TRANSFER)) return ok({ id: 5634714 });
      if (req.url === sharePage(CHAIN_A)) return phpParamPage();
      return undefined;
    },
  },
  // 签名接口失败时退到 PC 分享页；分享页在同一次调用里只请求一次
  {
    name: 'detail-chain-pc',
    op: 'songlist.getDetail',
    args: [`https://m.kugou.com/share/?chain=${CHAIN_B}`, 1],
    mock: (req) => {
      if (req.url.startsWith(TRANSFER)) return ok({ id: 5634714 });
      if (req.url === sharePage(CHAIN_B)) return phpParamPage();
      if (req.url.startsWith('https://pubsongscdn.kugou.com/')) return { statusCode: 500, body: '' };
      if (req.url === pcSharePage(CHAIN_B)) return { body: `<script>var dataFromSmarty = ${JSON.stringify([{ hash: HASHES[1] }, { hash: HASHES[0] }])}, x = 1;</script>` };
      return undefined;
    },
  },
  // zlist 网页链接：m3ws 接口给出歌单信息和总数，再按 90 一页取 hash
  {
    name: 'detail-zlist',
    op: 'songlist.getDetail',
    args: ['https://m3ws.kugou.com/share/zlist.html?listid=2005&uid=1&type=0&pagesize=30&page=1#from=share', 1],
    mock: (req) => {
      if (!req.url.startsWith('https://m3ws.kugou.com/zlist/list?')) return undefined;
      if (req.url.includes('pagesize=10000')) {
        return { body: JSON.stringify({ errcode: 0, info: { 0: { count: 3, name: 'zlist 歌单', pic: 'http://imge.kugou.com/{size}/z.jpg', list_create_username: '创建者' } } }) };
      }
      return ok({ list: { info: HASHES.map((hash) => ({ hash })) } });
    },
  },

  { name: 'hot', op: 'hotSearch' },
  { name: 'tip', op: 'tipSearch', args: ['周杰伦'], run: lxTipSearch },
  // util.js 的 createHttpFetch 宽松比较：error_code 是 null 时看 errcode，'0' 也算成功
  {
    name: 'tip-loose-code',
    op: 'tipSearch',
    args: ['测试'],
    run: lxTipSearch,
    mock: () => ({ body: JSON.stringify({ error_code: null, errcode: '0', data: [{ RecordDatas: [{ HintInfo: '测试 一' }, { HintInfo: '测试 二' }] }] }) }),
  },
  { name: 'tip-fail', op: 'tipSearch', args: ['测试'], run: lxTipSearch, mock: () => ({ statusCode: 502, body: '' }), rejects: true },
];

export default () => scenarios.map((sc) => ({ shrink: shrinkKg, ...sc }));
