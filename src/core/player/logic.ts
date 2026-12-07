/**
 * 播放核心的纯逻辑：音质选择、队列、播放模式、切歌、失败策略、会话恢复。
 * 不依赖任何平台，在 Node 里测试。store/player.ts 按这里算出的结果驱动原生播放器（src/player）。
 */

import type { Quality } from '../types/music';

export type { Quality };
export type PlayMode = 'list-loop' | 'single-loop' | 'random' | 'sequence';

/** 播放模式按这个顺序切换 */
export const PLAY_MODES: readonly PlayMode[] = ['list-loop', 'single-loop', 'random', 'sequence'];

/**
 * 从高到低尝试的音质（lx 的 TRY_QUALITYS_LIST 加上 hires、spatial）。
 * hires 是母带级，比 24bit FLAC 还高；spatial 是空间音频，混在 flac 前后都可以，
 * 但只在酷狗、汽水这类平台出现，取不到时自然往下落。
 */
export const TRY_QUALITIES: readonly Quality[] = ['hires', 'flac24bit', 'spatial', 'flac', '320k', '128k'];

/**
 * 从首选音质开始往下找，取第一个同时满足
 * "歌曲有这个音质"和"当前音源支持这个平台的这个音质"的；都不满足就用 128k。
 */
export function pickQuality(
  preferred: Quality,
  songQualities: Partial<Record<Quality, unknown>>,
  sourceQualities: readonly string[] | undefined,
): Quality {
  const start = TRY_QUALITIES.indexOf(preferred);
  if (start < 0) return '128k';
  for (const q of TRY_QUALITIES.slice(start)) {
    if (songQualities[q] && sourceQualities?.includes(q)) return q;
  }
  return '128k';
}

// -------------------------------------------------------------------- 队列

export type Queue<T> = {
  items: T[];
  index: number;
  /** 随机模式下已经播过的下标，避免短时间重复 */
  played: number[];
};

export function createQueue<T>(items: T[], index = 0): Queue<T> {
  return { items, index: clampIndex(index, items.length), played: [] };
}

function clampIndex(i: number, n: number): number {
  return n === 0 ? 0 : Math.max(0, Math.min(n - 1, i));
}

/**
 * 下一首的下标。返回 null 表示停止（顺序播放到末尾）。
 * - auto：true 表示播完自然切换，false 表示用户按了下一首。单曲循环只在 auto 时重复当前曲。
 * - random：传入 [0, 1) 的随机数，方便测试。
 */
export function nextIndex<T>(q: Queue<T>, mode: PlayMode, dir: 1 | -1, auto: boolean, random: () => number = Math.random): number | null {
  const n = q.items.length;
  if (n === 0) return null;
  if (mode === 'single-loop' && auto) return q.index;
  if (mode === 'random') {
    if (n === 1) return 0;
    if (dir === -1 && q.played.length) return q.played[q.played.length - 1] ?? null;
    const recent = new Set(q.played.slice(-Math.floor(n / 2)));
    recent.add(q.index);
    const pool = [...Array(n).keys()].filter((i) => !recent.has(i));
    const from = pool.length ? pool : [...Array(n).keys()].filter((i) => i !== q.index);
    return from[Math.floor(random() * from.length)] ?? 0;
  }
  const next = q.index + dir;
  if (mode === 'sequence' && (next >= n || next < 0)) return auto ? null : clampIndex(next, n);
  return (next + n) % n;
}

export function moveTo<T>(q: Queue<T>, index: number, mode: PlayMode, dir: 1 | -1 = 1): Queue<T> {
  let played = q.played;
  if (mode === 'random') {
    played = dir === -1 ? q.played.slice(0, -1) : [...q.played, q.index].slice(-200);
  }
  return { ...q, index: clampIndex(index, q.items.length), played };
}

/** "下一首播放"插队：已经在队列里的先移除，再插到当前曲后面 */
export function insertNext<T>(q: Queue<T>, item: T, same: (a: T, b: T) => boolean): Queue<T> {
  const cur = q.items[q.index];
  const items = q.items.filter((x, i) => i === q.index || !same(x, item));
  const at = cur === undefined ? 0 : items.indexOf(cur) + 1;
  items.splice(at, 0, item);
  return { items, index: cur === undefined ? 0 : items.indexOf(cur), played: [] };
}

export function removeAt<T>(q: Queue<T>, i: number): Queue<T> {
  if (i < 0 || i >= q.items.length || i === q.index) return q;
  const items = q.items.slice();
  items.splice(i, 1);
  return { items, index: i < q.index ? q.index - 1 : q.index, played: [] };
}

export function move<T>(q: Queue<T>, from: number, to: number): Queue<T> {
  const n = q.items.length;
  if (from < 0 || from >= n || to < 0 || to >= n || from === to) return q;
  const items = q.items.slice();
  const [x] = items.splice(from, 1);
  items.splice(to, 0, x as T);
  let index = q.index;
  if (from === q.index) index = to;
  else if (from < q.index && to >= q.index) index -= 1;
  else if (from > q.index && to <= q.index) index += 1;
  return { items, index, played: [] };
}


// -------------------------------------------------------------------- 切歌

/**
 * 按"上一首"时，当前这首已经播了超过这么久，就回到开头而不是切到上一首（和多数播放器一致）。
 * 通知栏、锁屏、耳机的"上一首"也一样。
 */
export const PREV_RESTARTS_AFTER_MS = 3000;

export type Step<T> =
  /** 换到 queue.index 这一首；queue.played 是更新后的随机播放历史 */
  | { kind: 'play'; queue: Queue<T> }
  /** 当前这首从头播 */
  | { kind: 'restart' }
  /** 停下（顺序播放播完了最后一首） */
  | { kind: 'stop' }
  /** 什么都不做（顺序播放时在最后一首按了下一首） */
  | { kind: 'none' };

export type StepOptions = {
  /** true：播完自然切换（播放器的 ended 事件）；false：用户按了上一首 / 下一首（含通知栏、耳机） */
  auto: boolean;
  /** 当前播放位置，决定"上一首"是不是回到开头 */
  positionMs?: number;
  /** 随机模式下预先抽好的下一首（见 peekNext），这样界面能提前显示它的封面 */
  upNext?: number | null;
  random?: () => number;
};

/**
 * 切到哪一首：
 * - 单曲循环：播完从头再播；手动切歌照常前进
 * - 上一首：当前位置超过 PREV_RESTARTS_AFTER_MS 时从头播
 * - 顺序播放：播完最后一首停下；在最后一首手动按下一首什么都不做
 * - 随机：下一首用预先抽好的 upNext；上一首回到播放历史里的那首
 * - 算出来还是当前这首（比如队列只有一首）：从头播
 */
export function step<T>(q: Queue<T>, mode: PlayMode, dir: 1 | -1, opts: StepOptions): Step<T> {
  const n = q.items.length;
  if (n === 0) return { kind: 'stop' };
  if (opts.auto && mode === 'single-loop') return { kind: 'restart' };
  if (dir === -1 && !opts.auto && (opts.positionMs ?? 0) > PREV_RESTARTS_AFTER_MS) return { kind: 'restart' };

  const pre = opts.upNext;
  const usePre = dir === 1 && mode === 'random' && pre != null && pre >= 0 && pre < n && pre !== q.index;
  const to = usePre ? pre : nextIndex(q, mode, dir, opts.auto, opts.random);
  if (to === null) return { kind: 'stop' };
  if (to === q.index) return mode === 'sequence' && dir === 1 ? { kind: 'none' } : { kind: 'restart' };
  return { kind: 'play', queue: moveTo(q, to, mode, dir) };
}

/**
 * 手动按下一首会切到哪一首，界面用来提前显示相邻的封面。随机模式下每次调用重新抽，
 * 调用方把结果存下来，切歌时作为 upNext 传给 step。没有下一首（顺序播放的最后一首、队列只有一首）时返回 null。
 */
export function peekNext<T>(q: Queue<T>, mode: PlayMode, random: () => number = Math.random): number | null {
  const to = nextIndex(q, mode, 1, false, random);
  return to === null || to === q.index ? null : to;
}

/** 手动按上一首会切到哪一首。随机模式下没有播放历史时无法预知，返回 null */
export function peekPrev<T>(q: Queue<T>, mode: PlayMode): number | null {
  if (mode === 'random') return q.played[q.played.length - 1] ?? null;
  const to = nextIndex(q, mode, -1, false);
  return to === null || to === q.index ? null : to;
}

// -------------------------------------------------------------------- 音频缓存

/**
 * 一首歌在某个音质下的缓存 key：播放器的音频缓存和取链的链接缓存（core/music/online.ts）都用它。
 * 链接每次取都不一样，所以不能按 URL 缓存。
 */
export function trackCacheKey(songId: string, quality: Quality): string {
  return `${songId}_${quality}`;
}

/**
 * 取链之前先看有没有已经缓存好的音质，有就直接播，不用等音源。
 * - 有音源时：只看 pickQuality 会选的那个音质（和取链选的一样）
 * - 没有音源时（没导入、还在初始化）：从首选音质往下，歌曲有的音质都看一遍
 */
export function cachedQualities(
  preferred: Quality,
  songQualities: Partial<Record<Quality, unknown>>,
  sourceQualities: readonly string[] | undefined,
): Quality[] {
  if (sourceQualities) return [pickQuality(preferred, songQualities, sourceQualities)];
  const start = TRY_QUALITIES.indexOf(preferred);
  const higher = start < 0 ? [] : TRY_QUALITIES.slice(start).filter((q) => songQualities[q]);
  // TRY_QUALITIES 末尾已经是 128k，歌曲有 128k 时这里会重复，去重
  return [...new Set<Quality>([...higher, '128k'])];
}

/**
 * 命中的本地缓存是不是脏的（平台塞进来的试听片段、广告，或者被截断的音频）。
 *
 * L1 只看「整首都在缓存里」，不看时长，所以这种片段会一直命中、切源也不生效。
 * 判断标准和云端转存的试听过滤一致：预期时长明显长于实际时长就算脏。
 * - 预期 < 60 秒（短曲、试听版歌曲本身）不判断，避免误删正常缓存
 * - 实际不到预期的 75%，或者预期 >= 120 秒且实际不到 60% → 脏
 */
export function isSuspiciousCache(actualDurationMs: number, expectedDurationMs: number): boolean {
  if (!Number.isFinite(actualDurationMs) || actualDurationMs <= 0) return false;
  if (!Number.isFinite(expectedDurationMs) || expectedDurationMs < 60_000) return false;
  if (actualDurationMs < expectedDurationMs * 0.75) return true;
  if (expectedDurationMs >= 120_000 && actualDurationMs < expectedDurationMs * 0.6) return true;
  return false;
}

// -------------------------------------------------------------------- 失败策略

/**
 * 失败处理。两种失败：
 * - url：取链失败。core/music/online.ts 已经试过当前音源和换源，所以直接跳过；
 * - playback：播放器播不了（多半是链接过期，403/404）。先绕过链接缓存重新取一次
 *   （音源取不到时 online.ts 会自动换源），重新取到的还是播不了，再跳过。
 * 连续失败 3 首后停止；音源说"请求过多"时立即停止，不再跳。
 */
export type FailureCause = 'url' | 'playback';
export type FailureStep = 'refresh' | 'skip' | 'stop';

export type FailureState = {
  /** 当前这首是否已经刷新过链接 */
  refreshed: boolean;
  /** 连续失败的歌曲数 */
  consecutive: number;
};

export type FailureDecision = {
  step: FailureStep;
  state: FailureState;
  /** stop 的原因 */
  why?: 'too-many-requests' | 'too-many-failures';
};

export const MAX_CONSECUTIVE_FAILURES = 3;

export function initialFailure(): FailureState {
  return { refreshed: false, consecutive: 0 };
}

export function onFailure(s: FailureState, opts: { cause: FailureCause; tooManyRequests?: boolean }): FailureDecision {
  if (opts.tooManyRequests) return { step: 'stop', state: initialFailure(), why: 'too-many-requests' };
  if (opts.cause === 'playback' && !s.refreshed) return { step: 'refresh', state: { ...s, refreshed: true } };
  const consecutive = s.consecutive + 1;
  if (consecutive >= MAX_CONSECUTIVE_FAILURES) return { step: 'stop', state: initialFailure(), why: 'too-many-failures' };
  return { step: 'skip', state: { refreshed: false, consecutive } };
}

/** 一首歌开始正常出声后，清零连续失败计数 */
export function onPlaying(): FailureState {
  return initialFailure();
}

// -------------------------------------------------------------------- 会话恢复

/**
 * 重启 App 后恢复上次的队列、当前歌曲和进度，不自动播放。
 *
 * 队列和"播到哪"分开存：队列可能上千首，只在变化时写；位置每隔几秒写一次。
 * 队列里存完整的歌曲对象（界面的歌曲表只在内存里），交给音源时还要用到 meta 里的字段。
 */
export const SESSION_VERSION = 1;

export type SessionState = {
  /** 当前歌曲的 id，用来核对 index 有没有错位 */
  id: string;
  index: number;
  mode: PlayMode;
  positionMs: number;
  /** 0 表示不知道 */
  durationMs: number;
};

export type Session<T> = { items: T[]; name: string; index: number; mode: PlayMode; positionMs: number; durationMs: number };

export function serializeQueue<T>(name: string, items: readonly T[]): string {
  return JSON.stringify({ v: SESSION_VERSION, name, items });
}

export function serializeState(s: SessionState): string {
  return JSON.stringify({
    v: SESSION_VERSION,
    id: s.id,
    index: s.index,
    mode: s.mode,
    positionMs: Math.max(0, Math.round(s.positionMs)),
    durationMs: Math.max(0, Math.round(s.durationMs)),
  });
}

function parseJson(raw: string | undefined): Record<string, unknown> | null {
  if (!raw) return null;
  try {
    const v: unknown = JSON.parse(raw);
    return v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

const finite = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : 0);

/**
 * 读回会话。队列坏了或是空的返回 null；位置记录坏了就从队列第一首的开头开始。
 * 当前歌曲按 id 找回（index 对不上时以 id 为准）；找不到这首歌时进度归零。
 */
export function parseSession<T extends { id: string }>(
  queueRaw: string | undefined,
  stateRaw: string | undefined,
  isItem: (x: unknown) => x is T,
): Session<T> | null {
  const q = parseJson(queueRaw);
  if (!q || q.v !== SESSION_VERSION || !Array.isArray(q.items)) return null;
  const items = q.items.filter(isItem);
  if (!items.length) return null;
  const name = typeof q.name === 'string' ? q.name : '';

  const st = parseJson(stateRaw);
  const empty: Session<T> = { items, name, index: 0, mode: 'list-loop', positionMs: 0, durationMs: 0 };
  if (!st || st.v !== SESSION_VERSION) return empty;

  const mode = PLAY_MODES.includes(st.mode as PlayMode) ? (st.mode as PlayMode) : 'list-loop';
  const saved = typeof st.index === 'number' && Number.isInteger(st.index) ? st.index : 0;
  const id = typeof st.id === 'string' ? st.id : null;
  let index = items[saved]?.id === id ? saved : id === null ? -1 : items.findIndex((x) => x.id === id);
  const found = index >= 0;
  if (!found) index = clampIndex(saved, items.length);

  const durationMs = found ? finite(st.durationMs) : 0;
  const position = found ? finite(st.positionMs) : 0;
  return { items, name, index, mode, positionMs: durationMs ? Math.min(position, durationMs) : position, durationMs };
}
