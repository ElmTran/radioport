/**
 * 外壳的共享状态：tab 翻页位置、推入页、底部面板、播放页展开进度。
 * 都是 shared value，手势在 UI 线程直接读写；React 只订阅低频的离散状态。
 */
import { create } from 'zustand';
import { makeMutable } from 'react-native-reanimated';

import { springTo } from '@/ui/motion/spring';

import type { Board, SonglistItem, SonglistTag } from '@/core/sdk/types';
import type { MusicInfo, OnlineSource } from '@/core/types/music';

/** 顶部 tab 的页位置：0 我的 · 1 发现 · 2 搜索，拖动时是小数 */
export const pagerValue = makeMutable(0);

/** 播放页：0 = mini 条，1 = 全屏 */
export const playerOpen = makeMutable(0);
/** 播放页里上拉歌词：0 = 封面，1 = 歌词 */
export const lyricsOpen = makeMutable(0);

/** mini 缩略图在屏幕上的位置，共享元素展开的起点 */
export const miniThumbRect = makeMutable({ x: 22, y: 764, width: 44, height: 44 });

/** playlistId：从本地歌单里打开时给出，面板里多一个"从歌单移除" */
export type Sheet =
  | { kind: 'queue' }
  | { kind: 'song'; songId: string; playlistId?: string }
  /** 换源：在各个平台搜这首歌，选一个版本替换它 */
  | { kind: 'swap'; songId: string }
  /** 播放页切音质：列出当前音源在这个平台上能取到的音质 */
  | { kind: 'quality'; songId: string }
  /** 设置页的通用单选：标题 + 选项列表，选中即关闭 */
  | { kind: 'choose'; title: string; options: { value: string; label: string }[]; value: string; onPick: (v: string) => void }
  /** 歌单操作：重命名、排序、重新拉取、删除 */
  | { kind: 'playlist'; id: string }
  /** 选一个歌单放这些歌；带 moveFrom 就是从那个歌单移动过去 */
  | { kind: 'pick'; songs: MusicInfo[]; moveFrom?: string; onDone?: () => void }
  /** 歌单广场选分类。current 为 null 表示全部分类 */
  | { kind: 'tags'; source: OnlineSource; current: string | null; onPick: (tag: SonglistTag | null) => void }
  | null;
export type Pushed =
  | { kind: 'playlist'; id: string }
  | { kind: 'songlist'; item: SonglistItem }
  | { kind: 'board'; source: OnlineSource; board: Board }
  | { kind: 'recent' }
  | { kind: 'sources' }
  | { kind: 'settings' }
  | { kind: 'cloud' };

export type StackEntry = { key: number; page: Pushed; closing: boolean };

export const TAB_DISCOVER = 1;
export const TAB_SEARCH = 2;

type ShellStore = {
  tab: number;
  /** 打开过的 tab。发现页和搜索页第一次打开时才请求网络（首屏只加载我的音乐） */
  visited: number[];
  setTab(i: number): void;
  /** 推入页栈。pop() 只标记 closing，退出动画结束后由 remove() 真正移除 */
  stack: StackEntry[];
  push(p: Pushed): void;
  pop(): void;
  remove(key: number): void;
  /** 当前面板；closing 为 true 时正在播放关闭动画 */
  sheet: Sheet;
  sheetClosing: boolean;
  /** 传 null 表示关闭：先标记 closing，动画结束后由 clearSheet() 清掉 */
  openSheet(s: Sheet): void;
  clearSheet(): void;
  /** 播放页是否展开（离散状态，用于返回键和无障碍） */
  playerExpanded: boolean;
  setPlayerExpanded(v: boolean): void;
};

let stackSeq = 0;

export const useShell = create<ShellStore>((set) => ({
  tab: 0,
  visited: [0],
  setTab: (tab) => set((s) => (s.visited.includes(tab) ? { tab } : { tab, visited: [...s.visited, tab] })),
  stack: [],
  push: (page) => set((s) => ({ stack: [...s.stack, { key: ++stackSeq, page, closing: false }] })),
  pop: () =>
    set((s) => {
      const i = s.stack.findLastIndex((e) => !e.closing);
      if (i < 0) return s;
      const stack = s.stack.slice();
      stack[i] = { ...stack[i]!, closing: true };
      return { stack };
    }),
  remove: (key) => set((s) => ({ stack: s.stack.filter((e) => e.key !== key) })),
  sheet: null,
  sheetClosing: false,
  openSheet: (sheet) => set((s) => (sheet ? { sheet, sheetClosing: false } : s.sheet ? { sheetClosing: true } : s)),
  clearSheet: () => set({ sheet: null, sheetClosing: false }),
  playerExpanded: false,
  setPlayerExpanded: (playerExpanded) => set({ playerExpanded }),
}));

/** 展开播放页（点 mini 条、在列表里点歌之后）。reduced 来自 useTheme().reducedMotion */
export function expandPlayer(reduced: boolean): void {
  springTo(playerOpen, 1, 0, reduced);
  useShell.getState().setPlayerExpanded(true);
}
