/**
 * 生成 find-music.json：用 lx 的 findMusic 算出换源匹配的期望结果。
 * 用法：node tests/fixtures/gen-find-music.mjs
 *
 * 做法和 gen-convert.mjs 一样：从 lx 的 musicSdk/index.js 截出 findMusic 的源码，
 * 把 searchMusic 换成直接返回场景里给的搜索结果。
 * 场景一部分手写（覆盖每条规则），一部分用固定种子随机生成。
 */
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const lx = process.env.LX_REPO ?? join(homedir(), 'code/lx-music-mobile');
const sdkDir = join(lx, 'src/utils/musicSdk');
const src = readFileSync(join(sdkDir, 'index.js'), 'utf8');
const start = src.indexOf('export const findMusic');
if (start < 0) throw new Error('lx 源码结构变了，找不到 findMusic');
const dir = mkdtempSync(join(tmpdir(), 'rp-find-music-'));
const file = join(dir, 'find-music.mjs');
writeFileSync(
  file,
  [
    `import { versionChars } from ${JSON.stringify(pathToFileURL(join(sdkDir, 'versionChars.ts')).href)}`,
    'const searchMusic = async () => globalThis.__lists.filter((l) => l)',
    src.slice(start),
  ].join('\n'),
);
const { findMusic } = await import(pathToFileURL(file).href);
const { versionChars } = await import(pathToFileURL(join(sdkDir, 'versionChars.ts')).href);

const SOURCES = ['kw', 'kg', 'tx', 'wy', 'mg'];
let seq = 0;
const song = (source, name, singer, interval, albumName = '') => ({
  name,
  singer,
  source,
  songmid: `${source}${++seq}`,
  ...(source === 'kg' ? { hash: `H${seq}` } : {}),
  interval,
  albumName,
  albumId: '',
  img: '',
  typeUrl: {},
  types: [{ type: '128k', size: null }],
  _types: { '128k': { size: null } },
});

// ---------------------------------------------------------------- 手写场景

const T = { name: '晴天', singer: '周杰伦', albumName: '叶惠美', interval: '04:29' };
const manual = [
  {
    name: '歌名歌手时长全对的排第一，其次按档位',
    target: T,
    lists: {
      kw: [song('kw', '晴天', '周杰伦', '04:30', '叶惠美')],
      kg: [song('kg', '晴天', '周杰伦', '04:29', '别的专辑')],
      tx: [song('tx', '晴天', '周杰伦', '04:29', '叶惠美')],
      wy: [song('wy', '晴天 ', ' 周杰伦', '04:31', '叶惠美')],
    },
  },
  {
    name: '版本不同（Live、伴奏）不算同一首',
    target: T,
    lists: {
      kw: [song('kw', '晴天 (Live)', '周杰伦', '04:29'), song('kw', '晴天(伴奏)', '周杰伦', '04:29')],
      kg: [song('kg', '晴天（Live）', '周杰伦', '04:29')],
      mg: [song('mg', '晴天2', '周杰伦', '04:28')],
    },
  },
  {
    name: '原歌曲是 Live 版时只匹配 Live',
    target: { ...T, name: '晴天 (Live)' },
    lists: {
      kw: [song('kw', '晴天', '周杰伦', '04:29'), song('kw', '晴天 - Live', '周杰伦', '04:29')],
      tx: [song('tx', '晴天', '周杰伦', '04:29')],
    },
  },
  {
    name: '时长差 5 秒以内才算',
    target: T,
    lists: {
      kw: [song('kw', '晴天', '周杰伦', '04:35')],
      kg: [song('kg', '晴天', '周杰伦', '04:34')],
      tx: [song('tx', '晴天', '周杰伦', '04:24')],
      wy: [song('wy', '晴天', '周杰伦', '04:23')],
    },
  },
  {
    name: '多个歌手顺序和分隔符不同',
    target: { name: '告白气球', singer: 'A、B', albumName: '', interval: '03:35' },
    lists: {
      kw: [song('kw', '告白气球', 'B&A', '03:35')],
      kg: [song('kg', '告白气球', 'b/a', '03:35')],
      tx: [song('tx', '告白气球', 'A', '03:35')],
      wy: [song('wy', '告白气球', 'C', '03:35')],
    },
  },
  {
    name: '标点、空格、大小写不影响',
    target: { name: "Don't Stop Me Now", singer: 'Queen', albumName: 'Jazz', interval: '03:29' },
    lists: {
      kw: [song('kw', 'dont stop me now', 'QUEEN', '03:29', 'jazz')],
      kg: [song('kg', 'Don’t Stop Me Now', 'Queen', '03:29')],
      tx: [song('tx', 'Don\'t Stop Me Now (2011 Remaster)', 'Queen', '03:30', 'Jazz')],
    },
  },
  {
    name: '时长未知（--/--、null、0、空）',
    target: { ...T, interval: null },
    lists: {
      kw: [song('kw', '晴天', '周杰伦', '--/--')],
      kg: [song('kg', '晴天', '周杰伦', null)],
      tx: [song('tx', '晴天', '周杰伦', '04:29')],
      wy: [song('wy', '晴天', '周杰伦', '')],
      mg: [song('mg', '晴天', '周杰伦', '00:00')],
    },
  },
  {
    name: '原歌曲时长是 --/--',
    target: { ...T, interval: '--/--' },
    lists: {
      kw: [song('kw', '晴天', '周杰伦', '--/--')],
      kg: [song('kg', '晴天', '周杰伦', null)],
      tx: [song('tx', '晴天', '周杰伦', '04:29')],
    },
  },
  {
    name: '原歌曲没有歌手',
    target: { ...T, singer: '' },
    lists: {
      kw: [song('kw', '晴天', '谁都行', '04:29')],
      kg: [song('kg', '晴天啊', '', '04:29')],
    },
  },
  {
    name: '靠专辑和包含关系匹配',
    target: { name: '富士山下', singer: '陈奕迅', albumName: "What's Going On…?", interval: '04:19' },
    lists: {
      kw: [song('kw', '富士山下 国语版', '陈奕迅', '04:19', "What's Going On…?")],
      kg: [song('kg', '富士山下', '陈奕迅、某人', '04:19', '其他')],
      tx: [song('tx', '富士山', '陈奕迅', '04:19', '其他')],
      wy: [song('wy', '富士山下', '陈奕迅', '04:19', "What's Going On...?")],
    },
  },
  {
    name: '每个平台只取第一首符合的',
    target: T,
    lists: {
      kw: [song('kw', '晴天', '别人', '04:29'), song('kw', '晴天', '周杰伦', '04:29'), song('kw', '晴天', '周杰伦', '04:29')],
      kg: [song('kg', '晴天的歌', '周杰伦', '04:29'), song('kg', '晴天', '周杰伦', '04:28')],
    },
  },
  {
    name: '某个平台搜索失败',
    target: T,
    lists: { kw: null, kg: [song('kg', '晴天', '周杰伦', '04:29')], tx: null },
  },
  {
    name: '都匹配不上',
    target: T,
    lists: { kw: [song('kw', '雨天', '别人', '04:29')], kg: [] },
  },
  {
    name: '一小时以上的时长',
    target: { name: '长曲', singer: 'X', albumName: '', interval: '1:02:03' },
    lists: { kw: [song('kw', '长曲', 'X', '62:03')], kg: [song('kg', '长曲', 'X', '1:02:09')] },
  },
];

// ---------------------------------------------------------------- 随机场景

let state = 20261105;
const rand = () => {
  state = (state * 1103515245 + 12345) % 2147483648;
  return state / 2147483648;
};
const pick = (arr) => arr[Math.floor(rand() * arr.length)];

const NAMES = ['晴天', '晴天 (Live)', '晴天（伴奏）', '晴天 ', '晴 天', '晴天2', '天晴', 'Sunny Day', 'sunny day!', 'Sunny Day (Remix)', 'Mix Tape', '雨', '雨天', ''];
const SINGERS = ['周杰伦', '周杰伦、方文山', '方文山&周杰伦', 'Jay', 'jay', ' 周杰伦 ', '', 'A/B', 'B,A', '方文山'];
const ALBUMS = ['叶惠美', '叶 惠美', '', 'Album', 'album', '其他'];
const INTERVALS = ['04:29', '04:30', '04:34', '04:35', '04:24', '04:23', '--/--', null, '', '00:00', '4:29', '1:04:29'];

/** 随机生成的候选有一半是从原歌曲变出来的，这样大部分场景都有匹配结果 */
const vary = (value, pool) => (rand() < 0.5 ? value : pick(pool));

const random = [];
for (let i = 0; i < 150; i++) {
  const target = { name: pick(NAMES), singer: pick(SINGERS), albumName: pick(ALBUMS), interval: pick(INTERVALS) };
  const lists = {};
  for (const source of SOURCES) {
    if (rand() < 0.15) continue;
    if (rand() < 0.08) {
      lists[source] = null;
      continue;
    }
    const n = Math.floor(rand() * 4);
    lists[source] = Array.from({ length: n }, () =>
      song(source, vary(target.name, NAMES), vary(target.singer, SINGERS), vary(target.interval, INTERVALS), vary(target.albumName, ALBUMS)),
    );
  }
  random.push({ name: `随机 ${i + 1}`, target, lists });
}

// ---------------------------------------------------------------- 运行 lx

// fixture 里每首候选只存 [歌名, 歌手, 时长, 专辑]，期望结果存成 [第几个平台, 第几首] 加上 lx 输出的歌名和歌手
const compact = (m) => [m.name, m.singer, m.interval, m.albumName];

const cases = [];
for (const c of [...manual, ...random]) {
  const sourceOrder = SOURCES.filter((s) => s in c.lists);
  const lists = sourceOrder.map((s) => c.lists[s]);
  globalThis.__lists = lists.map((l, i) => (l ? { list: structuredClone(l), source: sourceOrder[i] } : null));
  // lx 的 getOtherSource 把 null 时长换成空字符串再交给 findMusic
  const out = await findMusic({ ...c.target, source: 'local', interval: c.target.interval ?? '' });
  const expected = out.map((m) => {
    const i = sourceOrder.indexOf(m.source);
    return [i, lists[i].findIndex((x) => x.songmid === m.songmid), m.name, m.singer];
  });
  cases.push({ name: c.name, target: c.target, sources: sourceOrder, lists: lists.map((l) => l && l.map(compact)), expected });
}

writeFileSync(new URL('./find-music.json', import.meta.url), JSON.stringify({ versionChars, cases }) + '\n');
console.log(`wrote ${cases.length} cases，其中有结果的 ${cases.filter((c) => c.expected.length).length} 个，多于一个结果的 ${cases.filter((c) => c.expected.length > 1).length} 个`);
