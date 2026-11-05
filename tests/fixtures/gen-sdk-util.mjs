/**
 * 生成 sdk-util.json：用 lx 的 decodeName（he）、formatPlayTime 等算出期望值。
 * 用法：node tests/fixtures/gen-sdk-util.mjs
 */
import { writeFileSync } from 'node:fs';

import { loadLx } from './sdk/harness.mjs';

const { decodeName, formatPlayCount } = await loadLx('utils/index.ts');
const { formatPlayTime, sizeFormate, dateFormat } = await loadLx('utils/common.ts');
const { formatSingerName } = await loadLx('utils/musicSdk/utils.js');

const names = [
  null,
  '',
  '普通歌名',
  'R&B',
  'AT&T',
  'Rock & Roll',
  'A&amp;B',
  '&lt;Live&gt;',
  '&quot;引号&quot;',
  'It&apos;s',
  'It&#39;s',
  'It&#x27;s',
  'It&#X27;s',
  '&#20013;&#25991;',
  '&#x4e2d;&#x6587;',
  '&#128512;',
  '&#146;',
  '&#0;',
  '&#xD800;',
  '&#1114112;',
  'a&nbsp;b',
  'Beyonc&eacute;',
  'Caf&Eacute;',
  'M&uuml;ller',
  'Se&ntilde;or',
  '&copy;2020',
  '&hellip;',
  '&mdash;',
  '&ldquo;你好&rdquo;',
  '&yuml;&Yuml;',
  '&amp;amp;',
  '&#38;amp;',
  '&unknownentity;',
];

const singers = [
  [[{ name: '陈奕迅' }], undefined],
  [[{ name: '陈奕迅' }, { name: 'A&amp;B' }], undefined],
  [[{ name: '' }, { name: 'x' }], undefined],
  [[{ title: 'y' }, { title: 'z' }], 'title'],
  ['一个&amp;字符串', undefined],
  [null, undefined],
  [undefined, undefined],
  [123, undefined],
];

const out = {
  decodeName: names.map((input) => ({ input, expected: decodeName(input) })),
  formatPlayTime: [0, 0.5, 1, 59, 60, 61, 259, 3600, 6000, 119.9].map((input) => ({ input, expected: formatPlayTime(input) })),
  sizeFormate: [0, 1, 1023, 1024, 3200000, 26620000, 1073741824, 1500000000000].map((input) => ({ input, expected: sizeFormate(input) })),
  formatPlayCount: [0, 10000, 10001, 123456, 100000000, 100000001, 1234567890].map((input) => ({ input, expected: formatPlayCount(input) })),
  dateFormat: [
    [1600000000000, 'Y-M-D'],
    [1600000000000, undefined],
    ['2020-09-13', 'Y-M-D'],
    ['2020-09-13 20:26:40', undefined],
    ['2020-09-13 20:26:40.123', 'Y-M-D h:m:s'],
    ['2020-09-13T12:26:40.000Z', 'Y-M-D'],
    [0, 'Y-M-D'],
    ['', 'Y-M-D'],
  ].map(([input, format]) => ({ input, format, expected: dateFormat(input, format) })),
  formatSingerName: singers.map(([input, key]) => ({ input: input ?? null, isUndefined: input === undefined, key, expected: formatSingerName(input, key) })),
};

writeFileSync(new URL('./sdk-util.json', import.meta.url), JSON.stringify(out, null, 1) + '\n');
console.log('wrote', Object.entries(out).map(([k, v]) => `${k}=${v.length}`).join(' '));
