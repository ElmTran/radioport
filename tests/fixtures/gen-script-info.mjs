/**
 * 生成 script-info.json：用 lx 的 matchInfo 算出期望结果。
 * 用法：node tests/fixtures/gen-script-info.mjs [lx 仓库路径]
 */
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const lx = process.argv[2] ?? join(homedir(), 'code/lx-music-mobile');
const src = readFileSync(join(lx, 'src/utils/data.ts'), 'utf8');
const start = src.indexOf('const INFO_NAMES');
const end = src.indexOf('export const addUserApi');
if (start < 0 || end < 0) throw new Error('lx 源码结构变了，找不到 matchInfo');
const dir = mkdtempSync(join(tmpdir(), 'rp-fixture-'));
const file = join(dir, 'm.ts');
writeFileSync(file, src.slice(start, end) + '\nexport { matchInfo }\n');
const { matchInfo } = await import(pathToFileURL(file).href);

const header = (lines) => `/*!\n${lines.map((l) => ` * ${l}`).join('\n')}\n */`;
const inputs = [
  header(['@name 示例音源', '@description 描述', '@version 1.0.0', '@author someone', '@homepage https://example.com']),
  header(['@name 这是一个非常非常非常非常非常非常长的音源名称超过二十四个字', '@description ' + '描'.repeat(40), '@author ' + 'a'.repeat(60)]),
  '/**\r\n * @name  前后有空格  \r\n * @version 2\r\n * @unknown 忽略\r\n */',
  header(['没有字段的注释']),
  header(['@name 全豆要[聚合音源]', '@description 迭代9.3版本，聚合 星海/溯音/念心/长青/歌一刀专属汽水音乐，多链路自动回退', '@version 9.3 93特供版 DeepSeek优化', '@author 全豆要 and Gemini优化 Toskysun去混淆 TZB679兼容性处理']),
];
const cases = inputs.map((input) => ({ input, expected: matchInfo(input) }));
writeFileSync(new URL('./script-info.json', import.meta.url), JSON.stringify(cases, null, 2) + '\n');
console.log(`wrote ${cases.length} cases`);
