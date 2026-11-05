/**
 * 播放进度：shared value，不进 React 状态（TECH.md §5）。
 *
 * 现在由模拟时钟推进（还没有播放器，见 store/player.ts）；接入真实播放器后，
 * 改成每 250ms 左右从原生同步一次位置，UI 线程在两次同步之间按时间插值。
 */
import { useEffect } from 'react';
import { makeMutable, useFrameCallback } from 'react-native-reanimated';

import { usePlayer } from './player';

/** 当前位置，毫秒 */
export const positionMs = makeMutable(0);
/** 当前歌曲时长，毫秒 */
export const durationMs = makeMutable(1);
/** 1 = 正在走，0 = 暂停或加载中 */
export const running = makeMutable(0);

export function parseInterval(interval: string | null | undefined): number {
  if (!interval) return 0;
  const parts = interval.split(':').map(Number);
  return parts.reduce((t, n) => t * 60 + (Number.isFinite(n) ? n : 0), 0) * 1000;
}

/** 平台没给时长（--/--、空）时，模拟播放按 4 分钟算，免得一开始就"播完"跳到下一首 */
const UNKNOWN_DURATION = 240_000;

export function seekTo(ms: number) {
  positionMs.value = Math.max(0, Math.min(ms, durationMs.value));
}

/**
 * 在根布局挂一次：跟随 store 的状态启停时钟，切歌时归零，播完自动下一首。
 */
export function useProgressClock() {
  const state = usePlayer((s) => s.state);
  const songId = usePlayer((s) => s.queue[s.index]);
  const interval = usePlayer((s) => (s.queue[s.index] ? s.current()?.interval : null));

  useEffect(() => {
    positionMs.value = 0;
    durationMs.value = parseInterval(interval) || UNKNOWN_DURATION;
  }, [songId, interval]);

  useEffect(() => {
    running.value = state === 'playing' ? 1 : 0;
  }, [state]);

  useFrameCallback((frame) => {
    'worklet';
    if (running.value === 0 || frame.timeSincePreviousFrame == null) return;
    const next = positionMs.value + frame.timeSincePreviousFrame;
    positionMs.value = next >= durationMs.value ? durationMs.value : next;
  });

  // 播完：交给 JS 线程切下一首（低频，不影响动画）
  useEffect(() => {
    const id = setInterval(() => {
      const s = usePlayer.getState();
      if (s.state === 'playing' && positionMs.value >= durationMs.value) {
        if (s.mode === 'single-loop') positionMs.value = 0;
        else s.skip(1);
      }
    }, 500);
    return () => clearInterval(id);
  }, []);
}

/** mm:ss，worklet，供 UI 线程格式化时间 */
export function formatTime(ms: number): string {
  'worklet';
  const total = Math.max(0, Math.floor(ms / 1000));
  const m = Math.floor(total / 60);
  const s = total % 60;
  return `${m < 10 ? '0' : ''}${m}:${s < 10 ? '0' : ''}${s}`;
}
