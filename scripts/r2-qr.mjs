#!/usr/bin/env node
/**
 * 在电脑上把 .local/r2.json 变成二维码，给第一台手机扫（第二台用 App 里的「分享配置」就行）。
 *
 *   node scripts/r2-qr.mjs            读 .local/r2.json
 *   node scripts/r2-qr.mjs path.json  读指定的文件
 *
 * 二维码内容和 App 共用 src/core/cloud/share.ts 的编码，不会两边格式对不上。
 * 内容里有完整的密钥，只在终端里显示，不要截图发出去。
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';

import QRCode from 'qrcode';

import { encodeR2Share } from '../src/core/cloud/share.ts';

const file = path.resolve(process.cwd(), process.argv[2] ?? '.local/r2.json');
let raw;
try {
  raw = readFileSync(file, 'utf8');
} catch {
  console.error(`读不到 ${file}。先填好 accountId、bucket、accessKeyId、secretAccessKey 再运行。`);
  process.exit(1);
}

let cfg;
try {
  cfg = JSON.parse(raw);
} catch {
  console.error(`${file} 不是合法的 JSON。`);
  process.exit(1);
}

const missing = ['accountId', 'bucket', 'accessKeyId', 'secretAccessKey'].filter((k) => typeof cfg[k] !== 'string' || !cfg[k].trim());
if (!cfg.accountId && !cfg.endpoint) missing.push('accountId');
if (missing.length) {
  console.error(`配置缺少：${[...new Set(missing)].join('、')}`);
  process.exit(1);
}

const text = encodeR2Share(cfg);
console.log(`存储桶：${cfg.bucket}（Account ${cfg.accountId}）`);
console.log('用手机 App「设置 · 云端转存 · 扫码导入」扫下面这个码：\n');
console.log(await QRCode.toString(text, { type: 'terminal', small: true, errorCorrectionLevel: 'M' }));
console.log('\n码里有完整的密钥，扫完清一下屏幕（clear）。');
