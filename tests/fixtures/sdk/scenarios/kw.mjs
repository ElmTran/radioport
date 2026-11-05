/**
 * 酷我的录制场景，也是其他平台的模板。说明见 ../gen.mjs。
 * 歌词用自编文字走 mock，不把真实歌词提交进 git。
 */
import nodeCrypto from 'node:crypto';
import zlib from 'node:zlib';

import { trimArrays } from '../harness.mjs';

const XOR = Buffer.from('yeelion');

/** 按酷我的格式编码一段文本：tp=content 头 + deflate(base64(文本 xor yeelion)) */
function encodeLyric(text) {
  const raw = Buffer.from(text);
  const xored = Buffer.from(raw.map((b, i) => b ^ XOR[i % XOR.length]));
  return Buffer.concat([Buffer.from('tp=content\r\ncontent-length: 1\r\n\r\n'), zlib.deflateSync(Buffer.from(xored.toString('base64')))]);
}

// [kuwo:0357]：八进制 239 → offset 23、offset2 9
// 平台给的 <a,b> 满足 a+b = 2·offset·开始、a-b = 2·offset2·时长
const w = (start, duration) => `<${23 * start + 9 * duration},${23 * start - 9 * duration}>`;
// 酷我的翻译行紧跟原文，但时间戳是下一行的；所以时间戳重复时，先出现的那行是上一行的翻译
const LRCX = [
  '[ver:v1.0]',
  '[ti:测试歌名 &amp; 副题]',
  '[ar:测试歌手]',
  '[kuwo:0357]',
  `[00:01.00]${w(0, 300)}第${w(300, 400)}一${w(700, 300)}句`,
  `[00:03.50]${w(0, 0)}第一句的翻译`,
  // 第二个字开始时第一个字还没结束，要把第一个字裁短
  `[00:03.50]${w(0, 500)}第${w(300, 200)}二${w(500, 100)}句`,
  `[00:05.00]${w(0, 0)}第二句的翻译`,
  `[00:05.00]${w(100, 300)}没有翻译的第三句`,
  `[00:07.20]${w(0, 600)}末句`,
].join('\r\n');

const PLAIN_NO_OFFSET = ['[ti:没有逐字]', '[ar:测试]', '[00:01.00]普通一行', '[00:02.5]时间少一位', '[00:03.25]两位小数'].join('\n');

// 重复时间戳太多：既不是逐字也不像翻译，lx 判定失败
const BAD_DUP = ['[00:01.00]a', '[00:02.00]b', '[00:03.00]c', '[00:04.00]d', '[00:05.00]e', '[00:06.00]f', '[00:07.00]g', '[00:08.00]h', '[00:09.00]i', '[00:10.00]j', '[00:11.00]k', '[00:12.00]l', '[00:13.00]m', '[00:03.00]c2', '[00:04.00]d2', '[00:05.00]e2', '[00:06.00]f2', '[00:07.00]g2'].join('\n');

const SONG = {
  id: 'kw_1',
  name: '测试',
  singer: '测试',
  source: 'kw',
  interval: '03:00',
  meta: { songId: '1', albumName: '', picUrl: null, qualitys: [], _qualitys: {}, albumId: '' },
};

const WBD_KEY = Buffer.from('cFcnPcf6Kb85RC1y3V6M5A==', 'base64');

/** 榜单响应整体是 AES：解密 → 截短 → 再加密 */
function shrinkWbd(text) {
  const d = nodeCrypto.createDecipheriv('aes-128-ecb', WBD_KEY, null);
  const plain = Buffer.concat([d.update(Buffer.from(decodeURIComponent(text), 'base64')), d.final()]).toString();
  const c = nodeCrypto.createCipheriv('aes-128-ecb', WBD_KEY, null);
  const trimmed = JSON.stringify(trimArrays(JSON.parse(plain), 3));
  return Buffer.concat([c.update(trimmed), c.final()]).toString('base64');
}

export default () => [
  { name: 'search', op: 'search', args: ['富士山下 陈奕迅', 1, 3] },
  { name: 'search-entity', op: 'search', args: ['R&B', 1, 2] },
  { name: 'pic', op: 'getPic', args: (r) => [r.search.list[0]] },
  { name: 'lyric-lrcx', op: 'getLyric', args: [SONG], mock: () => ({ body: encodeLyric(LRCX) }) },
  { name: 'lyric-plain', op: 'getLyric', args: [SONG], mock: () => ({ body: encodeLyric(PLAIN_NO_OFFSET) }) },
  { name: 'lyric-bad-dup', op: 'getLyric', args: [SONG], mock: () => ({ body: encodeLyric(BAD_DUP) }), rejects: true },
  { name: 'lyric-bad-head', op: 'getLyric', args: [SONG], mock: () => ({ body: Buffer.from('nothing') }), rejects: true },

  { name: 'boards', op: 'leaderboard.getBoards' },
  { name: 'board-list', op: 'leaderboard.getList', args: ['93', 1], shrink: shrinkWbd },

  { name: 'sorts', op: 'songlist.sorts' },
  { name: 'tags', op: 'songlist.getTags' },
  { name: 'list-all', op: 'songlist.getList', args: ['new', null, 1] },
  { name: 'list-tag', op: 'songlist.getList', args: (r) => ['new', r.tags.tags.flatMap((g) => g.list).find((t) => t.id.endsWith('-10000')).id, 1] },
  { name: 'list-group', op: 'songlist.getList', args: (r) => ['new', r.tags.tags.flatMap((g) => g.list).find((t) => t.id.endsWith('-43')).id, 1] },
  { name: 'detail-digest8', op: 'songlist.getDetail', args: (r) => [r['list-all'].list[0].id, 1] },
  { name: 'detail-link', op: 'songlist.getDetail', args: (r) => [`http://www.kuwo.cn/playlist_detail/${r['list-all'].list[0].id.split('__')[1]}`, 1] },
  { name: 'detail-id', op: 'songlist.getDetail', args: (r) => [r['list-all'].list[0].id.split('__')[1], 1] },
  { name: 'detail-album', op: 'songlist.getDetail', args: ['digest-13__9665399', 1] },

  { name: 'hot', op: 'hotSearch' },
  { name: 'tip', op: 'tipSearch', args: ['周杰伦'] },
];
