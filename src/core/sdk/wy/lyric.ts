/**
 * 网易云歌词（eapi song/lyric/v1）。有逐字歌词（yrc）时以它为准：
 * - yrc 每行 `[行开始,行时长]`，每个字前面是 `(绝对开始,时长,0)`；
 * - 作词、作曲之类的信息是一行 JSON：`{"t":毫秒,"c":[{"tx":"作词: "},{"tx":"某某"}]}`；
 * - ytlrc / yromalrc 是 yrc 配套的翻译和罗马音，时间标签要换成原文对应行的。
 * 没有 yrc 时直接用 lrc / tlyric / romalrc。
 * 行为参考 lx wy/lyric.js。
 */
import type { LyricInfo, MusicInfoOnline } from '../../types/music';
import { requestJson } from '../http';
import { expectSource } from '../util';
import { eapi } from './crypto';
import { UA } from './util';

const LINE_TIME = /^\[(\d+),\d+\]/;
const WORD_TIME = /\(\d+,\d+,\d+\)/;
const WORD_TIME_ALL = /(\(\d+,\d+,\d+\))/g;
const LRC_TIME = /^\[([\d:.]+)\]/;
const HAS_MS2 = /\[\d+:\d+\.\d{2}]/;
const HAS_MS3 = /\[\d+:\d+\.\d{3}]/;

/** 毫秒 → [mm:ss.mmm]；pad3 为 false 时只留两位小数（截断，不是四舍五入） */
function msFormat(ms: number, pad3 = true): string {
  if (Number.isNaN(ms)) return '';
  let frac = String(ms % 1000).padStart(pad3 ? 3 : 2, '0');
  if (!pad3 && frac.length > 2) frac = frac.slice(0, 2);
  const seconds = ms / 1000;
  const m = String(Math.trunc(seconds / 60)).padStart(2, '0');
  const s = String(Math.trunc(seconds % 60)).padStart(2, '0');
  return `[${m}:${s}.${frac}]`;
}

/**
 * 把 JSON 信息行转成普通的 LRC 行，其余行原样保留。
 * 整段歌词用两位小数时，转出来的时间也用两位，免得混用。
 */
function expandInfoLines(text: string): string[] | null {
  const content = text.trim().replace(/\r/g, '');
  if (!content) return null;
  const pad3 = HAS_MS3.test(content) || !HAS_MS2.test(content);
  return content.split('\n').map((line) => {
    if (!line.startsWith('{"')) return line;
    try {
      const info = JSON.parse(line);
      const tag = msFormat(info.t, pad3);
      return tag ? `${tag}${info.c.map((c: any) => c.tx).join('')}` : '';
    } catch {
      return '';
    }
  });
}

/** yrc → 普通歌词 + lxlyric。逐字时间从绝对时间换成相对行首 */
function parseYrc(lines: string[]): { lyric: string; lxlyric: string } {
  const lrcLines: string[] = [];
  const lxLines: string[] = [];
  for (const raw of lines) {
    const line = raw.trim();
    const m = LINE_TIME.exec(line);
    if (!m) {
      if (line.startsWith('[offset')) {
        lxLines.push(line);
        lrcLines.push(line);
      }
      continue;
    }
    const lineStart = parseInt(m[1] as string, 10);
    const timeTag = msFormat(lineStart);
    if (!timeTag) continue;
    const words = line.replace(LINE_TIME, '');
    lrcLines.push(`${timeTag}${words.replace(WORD_TIME_ALL, '')}`);

    const times = words.match(WORD_TIME_ALL);
    if (!times) continue;
    // yrc 是"(开始,时长,0)字"，时间在前，所以切出来的第一段（时间之前）是空的，扔掉
    const texts = words.split(WORD_TIME).slice(1);
    const out = times.map((t, i) => {
      const [, start, duration] = /\((\d+),(\d+),\d+\)/.exec(t) as RegExpExecArray;
      return `<${Math.trunc(Math.max(parseInt(start as string, 10) - lineStart, 0))},${duration}>${texts[i]}`;
    });
    lxLines.push(`${timeTag}${out.join('')}`);
  }
  return { lyric: lrcLines.join('\n'), lxlyric: lxLines.join('\n') };
}

/**
 * `mm:ss.mmm` → 用来比较远近的数。和 lx 一样把分钟乘了 3600000，
 * 同一分钟内比较没问题，跨分钟的两行会被认为离得很远。
 */
function timeValue(time: string): number {
  if (!time) return 0;
  const parts = (time.includes('.') ? time : `${time}.0`).split(/:|\./);
  while (parts.length < 3) parts.unshift('0');
  const [m, s, ms] = parts as [string, string, string];
  return parseInt(m, 10) * 3600000 + parseInt(s, 10) * 1000 + parseInt(ms, 10);
}

/**
 * 把翻译（或罗马音）每行的时间标签换成原文里相差不到 100ms 的那行的，对不上的行丢掉。
 * 原文行用掉一次就不再用；没对上的原文行留给后面的翻译行（和 tx 的做法不同）。
 */
function alignToLyric(lyric: string, target: string): string {
  let lyricLines = lyric.split('\n');
  const out: string[] = [];
  for (const line of target.split('\n')) {
    const m = LRC_TIME.exec(line);
    if (!m) continue;
    if (!line.replace(LRC_TIME, '').trim()) continue;
    const t1 = timeValue(m[1] as string);
    const skipped: string[] = [];
    while (lyricLines.length) {
      const lyricLine = lyricLines.shift() as string;
      const lm = LRC_TIME.exec(lyricLine);
      // 不是时间行（比如 [offset:0]）直接扔掉，lx 也是这样
      if (!lm) continue;
      if (Math.abs(t1 - timeValue(lm[1] as string)) < 100) {
        out.push(line.replace(LRC_TIME, lm[0]).trim());
        break;
      }
      skipped.push(lyricLine);
    }
    lyricLines = [...skipped, ...lyricLines];
  }
  return out.join('\n');
}

type Raw = { yrc?: string; ytlrc?: string; yromalrc?: string; lrc?: string; tlrc?: string; romalrc?: string };

export function parseLyric({ yrc, ytlrc, yromalrc, lrc, tlrc, romalrc }: Raw): LyricInfo {
  const info = { lyric: '', tlyric: '', rlyric: '', lxlyric: '' };
  const yrcLines = yrc ? expandInfoLines(yrc) : null;
  if (yrcLines) {
    const result = parseYrc(yrcLines);
    const t = ytlrc ? expandInfoLines(ytlrc) : null;
    if (t) info.tlyric = alignToLyric(result.lyric, t.join('\n'));
    const r = yromalrc ? expandInfoLines(yromalrc) : null;
    if (r) info.rlyric = alignToLyric(result.lyric, r.join('\n'));
    // JSON 信息行转出来的 LRC 行放在最前面
    const headers = yrcLines.filter((l) => /^\[[\d:.]+\]/.test(l)).join('\n');
    info.lyric = `${headers}\n${result.lyric}`;
    info.lxlyric = result.lxlyric;
    return info;
  }
  info.lyric = (lrc && expandInfoLines(lrc)?.join('\n')) || '';
  info.tlyric = (tlrc && expandInfoLines(tlrc)?.join('\n')) || '';
  info.rlyric = (romalrc && expandInfoLines(romalrc)?.join('\n')) || '';
  return info;
}

/**
 * 有的歌词毫秒前面用冒号：[00:01:50]，改成 [00:01.50]（lx issue #370）。
 * 只有原文或翻译真的改了，罗马音才跟着改。
 */
function fixColonLabels(lrc: string, tlrc: string | undefined, romalrc: string | undefined): { lrc: string; tlrc?: string; romalrc?: string } {
  const COLON = /\[(\d{2}:\d{2}):(\d{2})]/g;
  const newLrc = lrc.replace(COLON, '[$1.$2]');
  const newTlrc = tlrc?.replace(COLON, '[$1.$2]') ?? tlrc;
  if (newLrc === lrc && newTlrc === tlrc) return { lrc, tlrc, romalrc };
  const newRoma = romalrc ? romalrc.replace(/\[(\d{2}:\d{2}):(\d{2,3})]/g, '[$1.$2]').replace(/\[(\d{2}:\d{2}\.\d{2})0]/g, '[$1]') : romalrc;
  return { lrc: newLrc, tlrc: newTlrc, romalrc: newRoma };
}

export async function getLyric(music: MusicInfoOnline): Promise<LyricInfo> {
  const { songId } = expectSource(music, 'wy').meta;
  const { body } = await requestJson('https://interface3.music.163.com/eapi/song/lyric/v1', {
    headers: { 'User-Agent': UA, origin: 'https://music.163.com' },
    form: eapi('/api/song/lyric/v1', { id: songId, cp: false, tv: 0, lv: 0, rv: 0, kv: 0, yv: 0, ytv: 0, yrv: 0 }),
  });
  // lx 这里失败不重试
  if (body.code !== 200 || !body?.lrc?.lyric) throw new Error('获取歌词失败');
  const fixed = fixColonLabels(body.lrc.lyric, body.tlyric?.lyric, body.romalrc?.lyric);
  const info = parseLyric({
    yrc: body.yrc?.lyric,
    ytlrc: body.ytlrc?.lyric,
    yromalrc: body.yromalrc?.lyric,
    lrc: fixed.lrc,
    tlrc: fixed.tlrc,
    romalrc: fixed.romalrc,
  });
  if (!info.lyric) throw new Error('获取歌词失败');
  return info;
}
