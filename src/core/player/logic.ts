/**
 * 播放核心的纯逻辑（PRD §4 F4、§5）：音质选择、队列、播放模式、失败策略。
 * 不依赖任何平台，在 Node 里测试。真实播放器（track-player 或 Media3）只负责执行这里算出的结果。
 */

export type Quality = '128k' | '320k' | 'flac' | 'flac24bit';
export type PlayMode = 'list-loop' | 'single-loop' | 'random' | 'sequence';

/** 从高到低尝试的音质（lx 的 TRY_QUALITYS_LIST） */
export const TRY_QUALITIES: readonly Quality[] = ['flac24bit', 'flac', '320k'];

/**
 * PRD §5 第 1 步：从首选音质开始往下找，取第一个同时满足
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

// -------------------------------------------------------------------- 失败策略

/**
 * PRD F4 失败处理：先刷新链接重试一次 → 换源 → 还不行就跳到下一首并提示原因。
 * 连续失败 3 首后停止播放。
 */
export type FailureStep = 'refresh' | 'fallback' | 'skip' | 'stop';

export type FailureState = {
  /** 当前这首已经尝试过的步骤 */
  tried: FailureStep[];
  /** 连续失败的歌曲数 */
  consecutive: number;
};

export const MAX_CONSECUTIVE_FAILURES = 3;

export function initialFailure(): FailureState {
  return { tried: [], consecutive: 0 };
}

/**
 * 当前这首播放失败后下一步做什么。
 * - allowFallback：设置里是否允许自动换源
 * - tooManyRequests：音源报"请求过多"时不换源（PRD §5 第 4 步）
 */
export function onFailure(s: FailureState, opts: { allowFallback: boolean; tooManyRequests?: boolean }): { step: FailureStep; state: FailureState } {
  if (!s.tried.includes('refresh')) {
    return { step: 'refresh', state: { ...s, tried: [...s.tried, 'refresh'] } };
  }
  if (opts.allowFallback && !opts.tooManyRequests && !s.tried.includes('fallback')) {
    return { step: 'fallback', state: { ...s, tried: [...s.tried, 'fallback'] } };
  }
  const consecutive = s.consecutive + 1;
  if (consecutive >= MAX_CONSECUTIVE_FAILURES) return { step: 'stop', state: { tried: [], consecutive } };
  return { step: 'skip', state: { tried: [], consecutive } };
}

/** 一首歌开始正常播放后，清零连续失败计数 */
export function onPlaying(): FailureState {
  return initialFailure();
}
