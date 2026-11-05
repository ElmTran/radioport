/**
 * 酷我歌词。接口返回压缩后的文本；lrcx 模式还要 base64 + 与 yeelion 异或，
 * 逐字时间要按 [kuwo:八进制] 标签里的 offset 换算。翻译和原文混在一起返回，见 splitTranslation。
 * 行为参考 lx kw/lyric.js、decodeLyric.js、util.js 的 lrcTools。
 */
import { getPlatform } from '../../platform';
import type { LyricInfo, MusicInfoOnline } from '../../types/music';
import { base64ToBytes, utf8 } from '../../util/bytes';
import { BadResponseError, requestBinary } from '../http';
import { decodeName, expectSource } from '../util';

const XOR_KEY = utf8.encode('yeelion');
const HEAD_END = utf8.encode('\r\n\r\n');

function indexOfBytes(data: Uint8Array, needle: Uint8Array): number {
  outer: for (let i = 0; i + needle.length <= data.length; i++) {
    for (let j = 0; j < needle.length; j++) if (data[i + j] !== needle[j]) continue outer;
    return i;
  }
  return -1;
}

export function decodeKwLyric(raw: Uint8Array, lyricx: boolean): string {
  if (utf8.decode(raw.subarray(0, 10)).toLowerCase() !== 'tp=content') return '';
  const inflated = getPlatform().zip.inflate(raw.subarray(indexOfBytes(raw, HEAD_END) + HEAD_END.length));
  if (!lyricx) return utf8.decode(inflated);
  const bytes = base64ToBytes(utf8.decode(inflated));
  const out = new Uint8Array(bytes.length);
  for (let i = 0; i < bytes.length; i++) out[i] = (bytes[i] as number) ^ (XOR_KEY[i % XOR_KEY.length] as number);
  return utf8.decode(out);
}

// ---------------------------------------------------------------- 原文和翻译分开

type LrcLine = { time: string; text: string };

const TIME_PREFIX = /^\[([\d:.]*)\]/;
const HAS_TIME = /\[\d{1,2}:.*\d{1,4}]/;
const LYRICX_TAG = /^<-?\d+,-?\d+>/;
const TAG_LINE = /\[(ver|ti|ar|al|offset|by|kuwo):\s*(\S+(?:\s+\S+)*)\s*\]/;
const WORD_LINE = /^(\[\d{1,2}:.*\d{1,4}\])\s*(\S+(?:\s+\S+)*)?\s*/;
const WORD_TIME = /<(-?\d+),(-?\d+)(?:,-?\d+)?>/;
const WORD_TIME_ALL = /<(-?\d+),(-?\d+)(?:,-?\d+)?>/g;

/**
 * 酷我的翻译行紧跟在原文后面，但时间戳是下一行的：
 *   [00:01]第一句 / [00:03]第一句的翻译 / [00:03]第二句
 * 所以时间戳重复时，先出现的那行是上一行的翻译，它的时间要改回上一行的。
 */
function splitTranslation(lines: LrcLine[]): { lrc: LrcLine[]; lrcT: LrcLine[] } {
  const seen = new Set<string>();
  const lrc: LrcLine[] = [];
  const lrcT: LrcLine[] = [];
  let isLyricx = false;
  for (const item of lines) {
    if (seen.has(item.time)) {
      if (lrc.length < 2) continue;
      const prev = lrc.pop() as LrcLine;
      prev.time = (lrc[lrc.length - 1] as LrcLine).time;
      lrcT.push(prev);
      lrc.push(item);
    } else {
      lrc.push(item);
      seen.add(item.time);
    }
    if (!isLyricx && LYRICX_TAG.test(item.text)) isLyricx = true;
  }
  if (!isLyricx && lrcT.length > lrc.length * 0.3 && lrc.length - lrcT.length > 6) {
    throw new Error('歌词里重复的时间戳太多，无法区分翻译');
  }
  return { lrc, lrcT };
}

const joinLrc = (tags: string[], lines: LrcLine[]): string => `${tags.join('\n')}\n${lines.map((l) => `[${l.time}]${l.text}\n`).join('')}`;

function parseLrc(text: string): { lyric: string; tlyric: string } {
  const tags: string[] = [];
  const lines: LrcLine[] = [];
  for (const raw of text.split(/\r\n|\r|\n/)) {
    const line = raw.trim();
    const m = TIME_PREFIX.exec(line);
    if (m) {
      const time = m[1] as string;
      lines.push({ time: /\.\d\d$/.test(time) ? `${time}0` : time, text: line.replace(TIME_PREFIX, '').trim() });
    } else if (TAG_LINE.test(line)) {
      tags.push(line);
    }
  }
  const { lrc, lrcT } = splitTranslation(lines);
  return {
    lyric: decodeName(joinLrc(tags, lrc)),
    tlyric: lrcT.length ? decodeName(joinLrc(tags, lrcT)) : '',
  };
}

// ---------------------------------------------------------------- 逐字

type WordTime = { startTime: number; endTime: number; timeStr: string; newTimeStr?: string };

/**
 * 酷我的逐字时间是 <a,b>，开始 = |a+b| / 2offset，时长 = |a-b| / 2offset2。
 * 前一个字的结束时间不能超过后一个字的开始时间。
 */
function parseLyricx(lrc: string): string {
  let offset = 1;
  let offset2 = 1;
  let ok = true;
  const lines: string[] = [];
  const tags: string[] = [];

  const wordInfo = (a: string, b: string, prev: WordTime | undefined): WordTime => {
    const x = parseInt(a, 10);
    const y = parseInt(b, 10);
    const startTime = Math.trunc(Math.abs((x + y) / (offset * 2)));
    const endTime = Math.trunc(Math.abs((x - y) / (offset2 * 2)) + startTime);
    if (prev && startTime < prev.endTime) {
      prev.endTime = startTime;
      if (prev.startTime > prev.endTime) prev.startTime = prev.endTime;
      prev.newTimeStr = `<${prev.startTime},${Math.trunc(prev.endTime - prev.startTime)}>`;
    }
    return { startTime, endTime, timeStr: `<${startTime},${Math.trunc(endTime - startTime)}>` };
  };

  for (const line of lrc.split(/\r\n|\r|\n/)) {
    if (!ok) throw new Error('逐字歌词的 offset 不对');
    if (line.length < 6) continue;

    const wm = WORD_LINE.exec(line);
    if (wm) {
      let words = wm[2] ?? '';
      const times = words.match(WORD_TIME_ALL);
      if (!times) continue;
      let prev: WordTime | undefined;
      for (const timeStr of times) {
        const t = WORD_TIME.exec(timeStr) as RegExpExecArray;
        const info = wordInfo(t[1] as string, t[2] as string, prev);
        words = words.replace(timeStr, info.timeStr);
        if (prev?.newTimeStr) words = words.replace(prev.timeStr, prev.newTimeStr);
        prev = info;
      }
      lines.push((wm[1] as string) + words);
      continue;
    }

    const tm = TAG_LINE.exec(line);
    if (!tm) continue;
    if (tm[1] === 'kuwo') {
      let content = tm[2] as string;
      if (content.includes('][')) content = content.substring(0, content.indexOf(']['));
      const value = parseInt(content, 8);
      offset = Math.trunc(value / 10);
      offset2 = Math.trunc(value % 10);
      if (offset === 0 || Number.isNaN(offset) || offset2 === 0 || Number.isNaN(offset2)) ok = false;
    } else {
      tags.push(line);
    }
  }
  if (!lines.length) return '';
  const body = lines.join('\n');
  return tags.length ? `${tags.join('\n')}\n${body}` : body;
}

// ---------------------------------------------------------------- 接口

export async function getLyric(music: MusicInfoOnline): Promise<LyricInfo> {
  const { songId } = expectSource(music, 'kw').meta;
  const resp = await requestBinary(`http://mlyric.kuwo.cn/mobi.s?f=web&type=lyric&lrcx=1&rid=${songId}&encode=utf8`);
  if (resp.statusCode !== 200) throw new BadResponseError(`获取歌词失败：${resp.statusCode}`);

  const { lyric, tlyric } = parseLrc(decodeKwLyric(resp.body, true));
  let lxlyric = '';
  try {
    lxlyric = parseLyricx(lyric);
  } catch {
    // 逐字解析失败时退回普通歌词，不影响播放
  }
  const plain = lyric.replace(WORD_TIME_ALL, '');
  if (!HAS_TIME.test(plain)) throw new BadResponseError('歌词里没有时间标签');
  return { lyric: plain, tlyric: tlyric && tlyric.replace(WORD_TIME_ALL, ''), lxlyric };
}
