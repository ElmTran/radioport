/**
 * 生成 convert.json：用 lx 自己的 toNewMusicInfo / toOldMusicInfo 算出期望结果。
 * 用法：node tests/fixtures/gen-convert.mjs [lx 仓库路径，默认 ~/code/lx-music-mobile]
 * 做法：从 lx 的 src/utils/index.ts 截出这两个函数的源码，用 Node 的 TS 类型剥离直接运行。
 */
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const lx = process.argv[2] ?? join(homedir(), 'code/lx-music-mobile');
const src = readFileSync(join(lx, 'src/utils/index.ts'), 'utf8');
const start = src.indexOf('export const toNewMusicInfo');
const end = src.indexOf('export const fixNewMusicInfoQuality');
if (start < 0 || end < 0) throw new Error('lx 源码结构变了，找不到 toNewMusicInfo');
const dir = mkdtempSync(join(tmpdir(), 'rp-fixture-'));
const file = join(dir, 'convert.ts');
writeFileSync(file, src.slice(start, end));
const { toNewMusicInfo, toOldMusicInfo } = await import(pathToFileURL(file).href);

const q = (types) => ({
  types: types.map((type) => ({ type, size: '3.2M' })),
  _types: Object.fromEntries(types.map((type) => [type, { size: '3.2M' }])),
});
const olds = [
  { name: '富士山下', singer: '陈奕迅', source: 'kw', songmid: '228908', interval: '04:19', albumName: "What's Going On…?", albumId: '1', img: 'http://img/kw.jpg', ...q(['128k', '320k', 'flac']) },
  { name: '山丘', singer: '李宗盛', source: 'kg', songmid: '65', hash: 'ABCDEF0123', interval: '06:13', albumName: '山丘', albumId: '9', img: '', types: [{ type: '128k', size: '5M', hash: 'h1' }], _types: { '128k': { size: '5M', hash: 'h1' } } },
  { name: '夜曲', singer: '周杰伦', source: 'tx', songmid: '001zMQr71F1Qo8', songId: 97773, strMediaMid: '001zMQr71F1Qo8', albumMid: '002', interval: '03:46', albumName: '十一月的萧邦', albumId: 3, img: null, ...q(['128k', '320k', 'flac', 'flac32bit']) },
  { name: '夜空中最亮的星', singer: '逃跑计划', source: 'mg', songmid: '600907000002', copyrightId: '600907000002', lrcUrl: 'http://lrc', mrcUrl: 'http://mrc', trcUrl: '', interval: '04:12', albumName: '世界', albumId: '7', img: 'http://img/mg.jpg', ...q(['128k']) },
  { name: '杀死那个石家庄人', singer: '万能青年旅店', source: 'wy', songmid: 5257138, interval: '04:27', albumName: '万能青年旅店', albumId: 503, img: 'http://img/wy.jpg', ...q(['128k', '320k']) },
  { name: '本地', singer: '', source: 'local', songmid: '/sdcard/Music/a.flac', interval: '01:00', albumName: '', img: '' },
];
const cases = olds.map((old) => {
  const input = structuredClone(old);
  const newInfo = toNewMusicInfo(structuredClone(old));
  const back = toOldMusicInfo(structuredClone(newInfo));
  return { input, newInfo, back };
});
writeFileSync(new URL('./convert.json', import.meta.url), JSON.stringify(cases, null, 2) + '\n');
console.log(`wrote ${cases.length} cases`);
