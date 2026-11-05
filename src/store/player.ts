/**
 * 播放状态（界面层）。
 *
 * 现在由模拟播放器驱动（定时器推进度、模拟取链），接口和真实播放服务一致：
 * 播放核心（M3）完成后，把 simulate* 换成 src/player 的事件即可，界面不用改。
 *
 * 规则（TECH.md §5）：进度不进 store，走 Reanimated shared value，见 progress.ts。
 */
import { create } from 'zustand';

import { sample, songById, type SampleSong } from './sample';

export type PlayMode = 'list-loop' | 'single-loop' | 'random' | 'sequence';
export type PlayState = 'idle' | 'loading' | 'playing' | 'paused';

/** 取链阶段，用来在 mini 条和播放页显示"正在取链 / 正在换源" */
export type LoadPhase = { kind: 'fetch' } | { kind: 'fallback'; from: string; to: string } | null;

export type Toast = { id: number; text: string; sub?: string } | null;

type PlayerStore = {
  queue: string[];
  queueName: string;
  index: number;
  state: PlayState;
  phase: LoadPhase;
  mode: PlayMode;
  quality: string;
  toast: Toast;

  current(): SampleSong | null;
  playList(ids: string[], index: number, name: string): void;
  toggle(): void;
  skip(dir: 1 | -1): void;
  jump(index: number): void;
  playNext(id: string): void;
  remove(index: number): void;
  move(from: number, to: number): void;
  cycleMode(): void;
  showToast(text: string, sub?: string): void;
  /** 演示 I9：取链失败后自动换源 */
  simulateFallback(): void;
};

const MODES: PlayMode[] = ['list-loop', 'single-loop', 'random', 'sequence'];
export const MODE_LABEL: Record<PlayMode, string> = {
  'list-loop': '列表循环',
  'single-loop': '单曲循环',
  random: '随机播放',
  sequence: '顺序播放',
};
export const SOURCE_NAME: Record<string, string> = { kw: '酷我', kg: '酷狗', tx: 'QQ音乐', wy: '网易云', mg: '咪咕' };
export const QUALITY_LABEL: Record<string, string> = {
  '128k': '128K',
  '320k': '320K',
  flac: 'FLAC',
  flac24bit: 'FLAC 24BIT',
};

let toastSeq = 0;
let loadTimer: ReturnType<typeof setTimeout> | null = null;

export const usePlayer = create<PlayerStore>((set, get) => {
  /** 模拟取链：短暂 loading 后开始播放 */
  const load = (index: number, phase: LoadPhase = { kind: 'fetch' }, delay = 600) => {
    if (loadTimer) clearTimeout(loadTimer);
    const song = songById(get().queue[index] ?? '');
    set({ index, state: 'loading', phase, quality: song.quality });
    loadTimer = setTimeout(() => {
      loadTimer = null;
      set({ state: 'playing', phase: null });
    }, delay);
  };

  return {
    queue: [],
    queueName: '',
    index: 0,
    state: 'idle',
    phase: null,
    mode: (sample.player.mode as PlayMode) ?? 'list-loop',
    quality: '320k',
    toast: null,

    current() {
      const { queue, index, state } = get();
      if (state === 'idle') return null;
      const id = queue[index];
      return id ? songById(id) : null;
    },

    playList(ids, index, name) {
      set({ queue: ids, queueName: name });
      load(index);
    },

    toggle() {
      const { state } = get();
      if (state === 'playing') set({ state: 'paused' });
      else if (state === 'paused') set({ state: 'playing' });
    },

    skip(dir) {
      const { queue, index, mode } = get();
      if (!queue.length) return;
      const n = queue.length;
      const next = mode === 'random' ? Math.floor(Math.random() * n) : (index + dir + n) % n;
      load(next);
    },

    jump(index) {
      load(index);
    },

    playNext(id) {
      const { queue, index } = get();
      const rest = queue.filter((x, i) => x !== id || i === index);
      const at = rest.indexOf(queue[index] ?? '') + 1;
      rest.splice(at, 0, id);
      set({ queue: rest, index: rest.indexOf(queue[index] ?? '') });
      get().showToast('已添加到下一首播放');
    },

    remove(i) {
      const { queue, index } = get();
      if (i === index || queue.length <= 1) return;
      const q = queue.slice();
      q.splice(i, 1);
      set({ queue: q, index: i < index ? index - 1 : index });
    },

    move(from, to) {
      const { queue, index } = get();
      const q = queue.slice();
      const [id] = q.splice(from, 1);
      if (id === undefined) return;
      q.splice(to, 0, id);
      const cur = queue[index] ?? '';
      set({ queue: q, index: q.indexOf(cur) });
    },

    cycleMode() {
      const next = MODES[(MODES.indexOf(get().mode) + 1) % MODES.length] ?? 'list-loop';
      set({ mode: next });
      get().showToast(MODE_LABEL[next]);
    },

    showToast(text, sub) {
      set({ toast: { id: ++toastSeq, text, sub } });
    },

    simulateFallback() {
      const { from, to, message } = sample.player.fallbackExample;
      const { index } = get();
      if (get().state === 'idle') return;
      set({ state: 'loading', phase: { kind: 'fetch' } });
      if (loadTimer) clearTimeout(loadTimer);
      loadTimer = setTimeout(() => {
        set({ phase: { kind: 'fallback', from, to } });
        loadTimer = setTimeout(() => {
          loadTimer = null;
          set({ state: 'playing', phase: null, index });
          get().showToast(message, `${SOURCE_NAME[from] ?? from}取链失败，已自动换源`);
        }, 900);
      }, 700);
    },
  };
});

export function useCurrentSong(): SampleSong | null {
  return usePlayer((s) => (s.state === 'idle' ? null : (s.queue[s.index] ? songById(s.queue[s.index] as string) : null)));
}
