/**
 * 歌单管理的对话框状态和动作。对话框画在全局的 LibraryDialogs 里（在播放页和面板之上）。
 */
import { create } from 'zustand';

import type { Playlist } from '@/core/data/library';
import type { MusicInfo, OnlineSource } from '@/core/types/music';
import { boardIdOf, saveOnlineList, SAVE_LIMIT } from '@/store/library';
import { collectPages } from '@/store/paging';
import { usePlayer } from '@/store/player';
import { sdk } from '@/store/services';
import { remember } from '@/store/songs';

export type LibraryDialog =
  /** 新建歌单。带 songs 时建好后把歌放进去；再带 moveFrom 就是从那个歌单移动过来 */
  | { kind: 'create'; songs?: MusicInfo[]; moveFrom?: string; onDone?: () => void }
  | { kind: 'rename'; id: string; name: string }
  | { kind: 'delete'; id: string; name: string; count: number }
  /** 多选后从歌单批量移除 */
  | { kind: 'remove-songs'; playlistId: string; songIds: string[]; onDone?: () => void }
  /** 粘贴链接或 ID 打开歌单；识别不出平台时用 fallback */
  | { kind: 'open-list'; fallback: OnlineSource };

type DialogStore = {
  dialog: LibraryDialog | null;
  /** 正在播放关闭动画；动画结束后 clear() */
  closing: boolean;
  open(d: LibraryDialog): void;
  close(): void;
  clear(): void;
};

export const useLibraryDialog = create<DialogStore>((set) => ({
  dialog: null,
  closing: false,
  open: (dialog) => set({ dialog, closing: false }),
  close: () => set((s) => (s.dialog ? { closing: true } : s)),
  clear: () => set({ dialog: null, closing: false }),
}));

export const openLibraryDialog = (d: LibraryDialog): void => useLibraryDialog.getState().open(d);

const message = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** 收藏的在线歌单从平台重新拉取（PRD F6），整体替换本地副本 */
export async function refetchSavedList(pl: Playlist): Promise<void> {
  const { showToast } = usePlayer.getState();
  if (!pl.source || !pl.sourceListId) return;
  const source = pl.source as OnlineSource;
  const listId = pl.sourceListId;
  const provider = sdk(source);
  const bangid = boardIdOf(listId);
  showToast('正在重新拉取', `「${pl.name}」`);
  try {
    const songs = await collectPages(
      async (page) => {
        const r = bangid ? await provider.leaderboard.getList(bangid, page) : await provider.songlist.getDetail(listId, page);
        return { ...r, list: remember(r.list) };
      },
      SAVE_LIMIT,
      (m) => m.id,
    );
    saveOnlineList(source, listId, pl.name, songs);
    showToast('已重新拉取，歌单已更新', `「${pl.name}」${songs.length} 首`);
  } catch (e) {
    showToast('重新拉取失败', message(e));
  }
}
