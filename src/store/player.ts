/**
 * 播放状态（界面层）。
 *
 * 流程是真的：选歌 → 记最近播放 → 取链（PRD §5，失败时换源）→ 取歌词和封面。
 * 但手机上还没有播放器（Media3 模块还没写），也跑不了音源（QuickJS 沙箱还没写），
 * 所以取不到链接时进入"模拟播放"：进度按歌曲时长走，没有声音，界面上会标出来。
 * 播放器接好后，把 startEngine 换成真实播放，其余不用改。
 *
 * 规则（TECH.md §5）：进度不进 store，走 Reanimated shared value，见 progress.ts。
 */
import { create } from 'zustand';

import { buildLyric, type LyricLine } from '@/core/lyric/parse';
import { isTooManyRequests } from '@/core/music/online';
import { MAX_CONSECUTIVE_FAILURES, pickQuality } from '@/core/player/logic';
import { isOnline, QUALITIES, type MusicInfo, type MusicInfoOnline, type Quality } from '@/core/types/music';

import { recordPlay } from './library';
import { currentUrlSource, onlineMusic, PLAYBACK_SETTINGS } from './services';
import { getSong, remember, useCovers } from './songs';

export type PlayMode = 'list-loop' | 'single-loop' | 'random' | 'sequence';
export type PlayState = 'idle' | 'loading' | 'playing' | 'paused';

/** 取链阶段，用来在 mini 条和播放页显示"正在取链 / 正在换源"。to 为空表示还在其他平台搜这首歌 */
export type LoadPhase = { kind: 'fetch' } | { kind: 'fallback'; from: string; to?: string } | null;

export type Toast = { id: number; text: string; sub?: string } | null;

export type LyricState = { songId: string; status: 'loading' | 'ready' | 'none'; lines: LyricLine[] } | null;

type PlayerStore = {
  queue: string[];
  queueName: string;
  index: number;
  state: PlayState;
  phase: LoadPhase;
  mode: PlayMode;
  /** 这首实际用的音质；还没取到链接时为 null */
  quality: Quality | null;
  /** 正在模拟播放（没有播放器或没有音源） */
  simulated: boolean;
  lyric: LyricState;
  toast: Toast;

  current(): MusicInfo | null;
  playList(songs: MusicInfo[], index: number, name: string): void;
  toggle(): void;
  skip(dir: 1 | -1): void;
  jump(index: number): void;
  playNext(song: MusicInfo): void;
  remove(index: number): void;
  move(from: number, to: number): void;
  cycleMode(): void;
  showToast(text: string, sub?: string): void;
};

const MODES: PlayMode[] = ['list-loop', 'single-loop', 'random', 'sequence'];
export const MODE_LABEL: Record<PlayMode, string> = {
  'list-loop': '列表循环',
  'single-loop': '单曲循环',
  random: '随机播放',
  sequence: '顺序播放',
};
export const SOURCE_NAME: Record<string, string> = { kw: '酷我', kg: '酷狗', tx: 'QQ音乐', wy: '网易云', mg: '咪咕', local: '本地' };
export const QUALITY_LABEL: Record<string, string> = {
  '128k': '128K',
  '320k': '320K',
  flac: 'FLAC',
  flac24bit: 'FLAC 24BIT',
};

let toastSeq = 0;
/** 每次切歌加一，晚到的取链、歌词、封面结果对不上就丢掉 */
let loadSeq = 0;
/** 连续取链失败的歌曲数，连续 3 首就停（PRD F4） */
let failures = 0;

const message = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** 没有音源时显示的音质：假设音源什么都支持，按首选音质挑 */
const displayQuality = (song: MusicInfoOnline): Quality => pickQuality(PLAYBACK_SETTINGS.quality, song.meta._qualitys, QUALITIES);

export const usePlayer = create<PlayerStore>((set, get) => {
  const isCurrent = (token: number) => token === loadSeq;

  const loadLyric = (song: MusicInfoOnline, token: number) => {
    set({ lyric: { songId: song.id, status: 'loading', lines: [] } });
    onlineMusic()
      .getLyric(song)
      .then(
        (r) => {
          if (!isCurrent(token)) return;
          const lines = buildLyric(r.lyric);
          set({ lyric: { songId: song.id, status: lines.length ? 'ready' : 'none', lines } });
        },
        () => isCurrent(token) && set({ lyric: { songId: song.id, status: 'none', lines: [] } }),
      );
  };

  const loadCover = (song: MusicInfoOnline) => {
    if (song.meta.picUrl || useCovers.getState().urls[song.id]) return;
    onlineMusic()
      .getPic(song)
      .then(
        (r) => useCovers.getState().put(song.id, r.url),
        () => {},
      );
  };

  /** 拿到链接后开始播放。播放器还没接，先模拟 */
  const startEngine = (_url: string | null, quality: Quality | null) => {
    set({ state: 'playing', phase: null, quality, simulated: true });
  };

  const onUrlFailed = (song: MusicInfo, err: unknown, token: number) => {
    if (!isCurrent(token)) return;
    failures++;
    const reason = message(err);
    if (failures >= MAX_CONSECUTIVE_FAILURES || isTooManyRequests(err)) {
      set({ state: 'paused', phase: null });
      get().showToast('播放已停止', failures >= MAX_CONSECUTIVE_FAILURES ? `连续 ${failures} 首都没取到链接：${reason}` : reason);
      failures = 0;
      return;
    }
    get().showToast(`「${song.name}」播放失败，已跳过`, reason);
    get().skip(1);
  };

  const load = (index: number) => {
    const token = ++loadSeq;
    const song = getSong(get().queue[index]);
    if (!song) return;
    set({ index, state: 'loading', phase: { kind: 'fetch' }, quality: null, lyric: null });
    recordPlay(song);
    if (!isOnline(song)) {
      startEngine(null, null);
      return;
    }
    loadLyric(song, token);
    loadCover(song);

    if (!currentUrlSource()) {
      // 没有音源：短暂显示"正在取链"再开始模拟，和真实流程的观感一致
      setTimeout(() => isCurrent(token) && startEngine(null, displayQuality(song)), 400);
      return;
    }
    onlineMusic()
      .getMusicUrl(song, {
        onFallback: (candidate) => isCurrent(token) && set({ phase: { kind: 'fallback', from: song.source, to: candidate?.source } }),
      })
      .then((r) => {
        if (!isCurrent(token)) return;
        failures = 0;
        startEngine(r.url, r.quality);
        if (r.music.source !== song.source) {
          get().showToast(`已从${SOURCE_NAME[r.music.source] ?? r.music.source}获取`, `${SOURCE_NAME[song.source] ?? song.source}取链失败，已自动换源`);
        }
      })
      .catch((e) => onUrlFailed(song, e, token));
  };

  return {
    queue: [],
    queueName: '',
    index: 0,
    state: 'idle',
    phase: null,
    mode: 'list-loop',
    quality: null,
    simulated: false,
    lyric: null,
    toast: null,

    current() {
      const { queue, index, state } = get();
      if (state === 'idle') return null;
      return getSong(queue[index]) ?? null;
    },

    playList(songs, index, name) {
      remember(songs);
      failures = 0;
      set({ queue: songs.map((s) => s.id), queueName: name });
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
      const next = mode === 'random' && n > 1 ? (index + 1 + Math.floor(Math.random() * (n - 1))) % n : (index + dir + n) % n;
      load(next);
    },

    jump(index) {
      load(index);
    },

    playNext(song) {
      remember([song]);
      const { queue, index, state } = get();
      if (state === 'idle' || !queue.length) {
        get().playList([song], 0, '下一首播放');
        return;
      }
      const cur = queue[index] ?? '';
      if (song.id === cur) return;
      const rest = queue.filter((x) => x !== song.id);
      const at = rest.indexOf(cur) + 1;
      rest.splice(at, 0, song.id);
      set({ queue: rest, index: rest.indexOf(cur) });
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
  };
});

export function useCurrentSong(): MusicInfo | null {
  return usePlayer((s) => (s.state === 'idle' ? null : (getSong(s.queue[s.index]) ?? null)));
}
