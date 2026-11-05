/**
 * 播放进度：shared value，不进 React 状态（TECH.md §5）。
 *
 * 真实位置来自播放器的 progress 事件（约 250ms 一次），store/player.ts 收到后调 syncProgress；
 * 两次事件之间由 UI 线程按帧时间插值，下一次事件再校正。超过 MAX_EXTRAPOLATE_MS
 * 没收到事件（播放器卡住、刚从后台回来）就停住等校正，不会自己越走越远。
 *
 * 这里只有时钟，不判断"播完了"：播完由播放器的 ended 事件告诉 JS。
 * Android 上 App 退到后台后 JS 定时器不走，靠轮询切歌会停在这一首。
 *
 * JS 线程写 shared value 是排队交给 UI 线程的，写完马上读会读到旧值；
 * 所以 JS 这边另存一份最后同步的值（lastPosition / lastDuration），store 只读这一份。
 *
 * 这个文件不 import store/player.ts，免得循环依赖；是 player.ts 单向写这里的值。
 */
import { useEffect } from 'react';
import { makeMutable, useFrameCallback } from 'react-native-reanimated';

/** 当前位置，毫秒 */
export const positionMs = makeMutable(0);
/** 当前歌曲时长，毫秒。0 表示还不知道（平台没给，播放器也还没报） */
export const durationMs = makeMutable(0);
/** 1 = 正在走，0 = 暂停或加载中 */
export const running = makeMutable(0);
/** 距离上一次校正过了多久（UI 线程累加），毫秒 */
const sinceSync = makeMutable(0);

/** 事件间隔约 250ms；超过 4 个间隔没有消息就不再往前推 */
const MAX_EXTRAPOLATE_MS = 1000;

const js = { position: 0, duration: 0, running: false };
const clockListeners = new Set<(on: boolean) => void>();

/** 开关时钟。只在真正出声时开，暂停时不占用每一帧 */
export function setRunning(on: boolean): void {
  if (js.running === on) return;
  js.running = on;
  running.value = on ? 1 : 0;
  sinceSync.value = 0;
  for (const l of clockListeners) l(on);
}

/** 用播放器报的值（或 seek 的目标）校正。duration 不大于 0 时（还不知道）保留原来的时长 */
export function syncProgress(position: number, duration?: number): void {
  if (duration !== undefined && duration > 0 && duration !== js.duration) setDuration(duration);
  js.position = Math.max(0, position);
  positionMs.value = js.position;
  sinceSync.value = 0;
}

/** 换歌时设成平台给的时长；0 表示不知道 */
export function setDuration(duration: number): void {
  js.duration = Math.max(0, duration);
  durationMs.value = js.duration;
}

/** 最后一次同步的位置（不含 UI 线程的插值，最多差一个事件间隔） */
export function lastPosition(): number {
  return js.position;
}

export function lastDuration(): number {
  return js.duration;
}

/** 播放进度（0–1）。worklet。时长未知时是 0 */
export function progressOf(position: number, duration: number): number {
  'worklet';
  return duration > 0 ? Math.max(0, Math.min(1, position / duration)) : 0;
}

export function parseInterval(interval: string | null | undefined): number {
  if (!interval) return 0;
  const parts = interval.split(':').map(Number);
  return parts.reduce((t, n) => t * 60 + (Number.isFinite(n) ? n : 0), 0) * 1000;
}

/** 在根布局挂一次：播放时在 UI 线程按帧推进位置 */
export function useProgressClock(): void {
  const clock = useFrameCallback((frame) => {
    'worklet';
    const dt = frame.timeSincePreviousFrame;
    if (running.value === 0 || dt == null) return;
    const since = sinceSync.value + dt;
    sinceSync.value = since;
    const duration = durationMs.value;
    if (since > MAX_EXTRAPOLATE_MS || duration <= 0) return;
    positionMs.value = Math.min(positionMs.value + dt, duration);
  }, false);

  useEffect(() => {
    const listener = (on: boolean) => clock.setActive(on);
    clockListeners.add(listener);
    listener(js.running);
    return () => {
      clockListeners.delete(listener);
    };
  }, [clock]);
}

/** mm:ss，worklet，供 UI 线程格式化时间 */
export function formatTime(ms: number): string {
  'worklet';
  const total = Math.max(0, Math.floor(ms / 1000));
  const m = Math.floor(total / 60);
  const s = total % 60;
  return `${m < 10 ? '0' : ''}${m}:${s < 10 ? '0' : ''}${s}`;
}
