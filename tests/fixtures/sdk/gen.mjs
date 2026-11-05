/**
 * 录制差分测试的 fixture：跑 lx 的 SDK（真实网络），把请求、响应和结果写进 tests/fixtures/sdk/<平台>.json。
 *
 * 用法：node tests/fixtures/sdk/gen.mjs <kw|kg|tx|wy|mg>
 * 环境变量 LX_REPO 指定 lx 仓库，默认 ~/code/lx-music-mobile。
 *
 * 场景定义在 scenarios/<平台>.mjs：
 *   export default ({ lx, toNew, toOld, results }) => [
 *     { name, op, args, mock?, shrink?, trim?, run? },
 *   ];
 * - op：MusicProvider 上的方法路径，比如 'search'、'leaderboard.getList'
 * - args：调用参数。可以是函数 (results) => args，用前面场景的结果做参数
 * - run：覆盖默认的 lx 调用；默认规则见下面的 LX_CALLS
 * - rejects：true 表示 lx 应该失败，回放时要求我们也失败
 * - normalize：覆盖默认的字段映射（normalize.mjs）
 *
 * 响应里的长数组会截短；不进 git 的真实歌词用 mock 换成自编文字。
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

import { LX_ROOT, NOW, RANDOM, loadLx, lxRevision, record } from './harness.mjs';
import { normalizers } from './normalize.mjs';

const source = process.argv[2];
if (!source) throw new Error('用法：node tests/fixtures/sdk/gen.mjs <kw|kg|tx|wy|mg>');

// lx 的转换函数：和 gen-convert.mjs 一样从源码截出来
const utilsSrc = readFileSync(join(LX_ROOT, 'src/utils/index.ts'), 'utf8');
const start = utilsSrc.indexOf('export const toNewMusicInfo');
const end = utilsSrc.indexOf('export const fixNewMusicInfoQuality');
const dir = join(tmpdir(), `rp-sdk-gen-${process.pid}`);
mkdirSync(dir, { recursive: true });
const convertFile = join(dir, 'convert.ts');
writeFileSync(convertFile, utilsSrc.slice(start, end));
const { toNewMusicInfo, toOldMusicInfo } = await import(pathToFileURL(convertFile).href);
const toNew = (m) => toNewMusicInfo(structuredClone(m));
const toOld = (m) => toOldMusicInfo(structuredClone(m));

const unwrap = (r) => r?.promise ?? r;
const LX_CALLS = {
  search: (s, a) => s.musicSearch.search(...a),
  getLyric: (s, [m]) => unwrap(s.getLyric(toOld(m))),
  getPic: (s, [m]) => unwrap(s.getPic(toOld(m))),
  'leaderboard.getBoards': (s) => s.leaderboard.getBoards(),
  'leaderboard.getList': (s, a) => s.leaderboard.getList(...a),
  'songlist.sorts': (s) => s.songList.sortList,
  'songlist.getTags': (s) => s.songList.getTags(),
  'songlist.getList': (s, a) => s.songList.getList(...a),
  'songlist.getDetail': (s, a) => s.songList.getListDetail(...a),
  hotSearch: (s) => s.hotSearch.getList(),
  tipSearch: (s, a) => s.tipSearch.search(...a),
};

const lx = (await loadLx(`utils/musicSdk/${source}/index.js`)).default;
const scenarioFile = new URL(`./scenarios/${source}.mjs`, import.meta.url);
const define = (await import(scenarioFile.href)).default;

const norm = normalizers(toNew);
const results = {};
const scenarios = define({ lx, toNew, toOld, results });
const out = [];
for (const sc of scenarios) {
  const args = typeof sc.args === 'function' ? sc.args(results) : (sc.args ?? []);
  const call = sc.run ?? LX_CALLS[sc.op];
  if (!call) throw new Error(`没有 ${sc.op} 的默认 lx 调用，场景 ${sc.name} 要给 run`);
  process.stdout.write(`${source} ${sc.name} … `);
  const { output, requests, error } = await record(() => call(lx, args), sc);
  if (error) {
    if (!sc.rejects) throw new Error(`场景 ${sc.name} 在 lx 里失败了：${error}`);
    out.push({ name: sc.name, op: sc.op, args, requests, rejects: true });
    console.log(`${requests.length} 个请求，按预期失败：${error}`);
    continue;
  }
  if (sc.rejects) throw new Error(`场景 ${sc.name} 应该失败，但 lx 成功了`);
  const expected = (sc.normalize ?? norm[sc.op])(output, args);
  results[sc.name] = expected;
  out.push({ name: sc.name, op: sc.op, args, requests, expected });
  console.log(`${requests.length} 个请求`);
}

const file = new URL(`./${source}.json`, import.meta.url);
writeFileSync(file, JSON.stringify({ source, lx: lxRevision(), now: NOW, random: RANDOM, scenarios: out }, null, 1) + '\n');
console.log(`写入 ${file.pathname}`);
