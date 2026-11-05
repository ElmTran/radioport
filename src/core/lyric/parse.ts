/**
 * 歌词解析（PRD F5）：LRC、翻译对齐、lx 逐字格式（lxlyric）。
 *
 * lxlyric 每行形如 `[01:02.345]<0,320>雨<320,280>落<600,410>在`，
 * 尖括号里是"相对行首的开始毫秒, 持续毫秒"，后面跟着这个字（或词）。
 * 曲库 SDK 会把各平台的逐字格式（krc、qrc、yrc、mrc、lrcx）统一转成这个格式。
 */

export type LyricWord = { start: number; duration: number; text: string };

export type LyricLine = {
  /** 毫秒 */
  time: number;
  text: string;
  /** 有逐字数据时才有 */
  words?: LyricWord[];
  translation?: string;
  roman?: string;
};

export type LyricInput = {
  lyric: string;
  tlyric?: string | null;
  rlyric?: string | null;
  lxlyric?: string | null;
};

const TIME_FIELD = /^((?:\[\d{1,3}(?::\d{1,3}){0,2}(?:[.:]\d{1,3})?\])+)(.*)$/;
const TIME_TAG = /\[(\d{1,3}(?::\d{1,3}){0,2}(?:[.:]\d{1,3})?)\]/g;
const WORD = /<(\d+),(\d+)>([^<]*)/g;
const OFFSET = /^\[offset:\s*(-?\d+)\]$/i;

/** `mm:ss.xx` / `mm:ss.xxx` / `hh:mm:ss` → 毫秒。小数部分按位数换算（.5 = 500ms，.05 = 50ms） */
export function parseTimeTag(tag: string): number | null {
  const m = /^(\d{1,3})(?::(\d{1,3}))?(?::(\d{1,3}))?(?:[.:](\d{1,3}))?$/.exec(tag);
  if (!m) return null;
  let third = m[3];
  let fracStr = m[4];
  // `mm:ss:xxx`：第三段是三位数或超过 59 时，按毫秒理解（部分平台用冒号分隔毫秒），而不是 hh:mm:ss
  if (third !== undefined && fracStr === undefined && (third.length === 3 || Number(third) > 59)) {
    fracStr = third;
    third = undefined;
  }
  const parts = [m[1], m[2], third].filter((x): x is string => x !== undefined).map(Number);
  let seconds = 0;
  for (const p of parts) seconds = seconds * 60 + p;
  const frac = fracStr ? Number(fracStr.padEnd(3, '0').slice(0, 3)) : 0;
  return seconds * 1000 + frac;
}

/** 解析一段 LRC，返回按时间排序的行。同一行多个时间标签会展开成多行；空行丢弃 */
export function parseLrc(lrc: string): { time: number; text: string }[] {
  const out: { time: number; text: string }[] = [];
  let offset = 0;
  for (const raw of lrc.split(/\r\n|\n|\r/)) {
    const line = raw.trim();
    const off = OFFSET.exec(line);
    if (off) {
      offset = Number(off[1]);
      continue;
    }
    const m = TIME_FIELD.exec(line);
    if (!m) continue;
    const text = (m[2] ?? '').trim();
    if (!text) continue;
    for (const t of (m[1] ?? '').matchAll(TIME_TAG)) {
      const ms = parseTimeTag(t[1] ?? '');
      // LRC 的 offset 为正表示歌词提前
      if (ms !== null) out.push({ time: Math.max(0, ms - offset), text });
    }
  }
  return out.sort((a, b) => a.time - b.time);
}

/** 解析 lxlyric 的一行文字部分 */
export function parseWords(text: string): LyricWord[] {
  const words: LyricWord[] = [];
  for (const m of text.matchAll(WORD)) {
    const t = m[3] ?? '';
    if (!t) continue;
    words.push({ start: Number(m[1]), duration: Number(m[2]), text: t });
  }
  return words;
}

/**
 * 合并原文、翻译、罗马音、逐字。翻译和罗马音按时间对齐到原文行（允许 ±tolerance 毫秒的误差，
 * 各平台给的时间标签精度不一致）。逐字数据按同样的方式对齐。
 */
export function buildLyric(input: LyricInput, tolerance = 30): LyricLine[] {
  const lines: LyricLine[] = parseLrc(input.lyric).map((l) => ({ ...l }));
  if (!lines.length) return [];

  const attach = (src: string | null | undefined, key: 'translation' | 'roman') => {
    if (!src) return;
    for (const t of parseLrc(src)) {
      const line = nearest(lines, t.time, tolerance);
      if (line && !line[key]) line[key] = t.text;
    }
  };
  attach(input.tlyric, 'translation');
  attach(input.rlyric, 'roman');

  if (input.lxlyric) {
    for (const l of parseLrc(input.lxlyric)) {
      const words = parseWords(l.text);
      if (!words.length) continue;
      const line = nearest(lines, l.time, tolerance);
      if (line && !line.words) line.words = words;
    }
  }
  return lines;
}

function nearest(lines: LyricLine[], time: number, tolerance: number): LyricLine | undefined {
  let lo = 0;
  let hi = lines.length - 1;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if ((lines[mid]?.time ?? 0) < time) lo = mid + 1;
    else hi = mid;
  }
  let best: LyricLine | undefined;
  let bestD = Infinity;
  for (const i of [lo - 1, lo]) {
    const l = lines[i];
    if (!l) continue;
    const d = Math.abs(l.time - time);
    if (d < bestD) {
      best = l;
      bestD = d;
    }
  }
  return bestD <= tolerance ? best : undefined;
}

/** 当前行下标：time 之前（含）最后一行。worklet，可以在 UI 线程跟着进度算 */
export function lineAt(times: readonly number[], time: number): number {
  'worklet';
  let lo = 0;
  let hi = times.length - 1;
  if (hi < 0 || time < (times[0] ?? 0)) return -1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if ((times[mid] ?? 0) <= time) lo = mid;
    else hi = mid - 1;
  }
  return lo;
}

/**
 * 逐字进度：当前行里第 k 个字已经唱了多少（0–1）。
 * 没有逐字数据时，按行时长均分到每个字（和设计示例一致）。
 */
export function wordProgress(line: LyricLine, nextTime: number, k: number, time: number): number {
  'worklet';
  const rel = time - line.time;
  if (line.words && line.words[k]) {
    const w = line.words[k];
    if (rel <= w.start) return 0;
    if (w.duration <= 0) return 1;
    return Math.min(1, (rel - w.start) / w.duration);
  }
  const chars = Array.from(line.text);
  const dur = Math.max(1, nextTime - line.time);
  const each = dur / Math.max(1, chars.length);
  return Math.max(0, Math.min(1, (rel - k * each) / each));
}
