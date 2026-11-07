/**
 * 歌单管理的对话框状态和动作。对话框画在全局的 LibraryDialogs 里（在播放页和面板之上）。
 */
import * as DocumentPicker from 'expo-document-picker';
import { File } from 'expo-file-system';
import { create } from 'zustand';

import type { Playlist } from '@/core/data/library';
import type { ConflictMode } from '@/core/import/apply';
import { ImportError, importLxData, parseFile, type ImportResult } from '@/core/import/lx';
import type { MusicInfo, OnlineSource } from '@/core/types/music';
import { boardIdOf, importConflicts, importLxLists, saveOnlineList, SAVE_LIMIT } from '@/store/library';
import { collectPages } from '@/store/paging';
import { usePlayer } from '@/store/player';
import { sdk } from '@/store/services';
import { remember } from '@/store/songs';

export type LibraryDialog =
  /** 新建歌单。带 songs 时建好后把歌放进去；再带 moveFrom 就是从那个歌单移动过来 */
  | { kind: 'create'; songs?: MusicInfo[]; moveFrom?: string; onDone?: () => void }
  | { kind: 'rename'; id: string; name: string }
  | { kind: 'delete'; id: string; name: string; count: number }
  /**
   * 从歌单移除（多选批量、或列表行右滑一首）。playlistId 为 null 时是从最近播放移除；
   * name 是单首时的歌名，用在标题里
   */
  | { kind: 'remove-songs'; playlistId: string | null; songIds: string[]; name?: string; onDone?: () => void }
  /** 导入 LX 数据时，备份里有些歌单已经存在：让用户选覆盖或合并（PRD F7） */
  | { kind: 'import-conflict'; result: ImportResult; names: string[] }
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

/** 写入备份并提示结果 */
export function finishLxImport(result: ImportResult, mode: ConflictMode): void {
  const { showToast } = usePlayer.getState();
  try {
    const { lists, songs } = importLxLists(result, mode);
    showToast(`已导入 ${lists} 个歌单`, `新增 ${songs} 首`);
  } catch (e) {
    showToast('导入失败', message(e));
  }
}

/** PRD F7：选一个 LX 导出的文件（.lxmc、.json）导入 */
export async function importLxFile(): Promise<void> {
  const { showToast } = usePlayer.getState();
  let picked: DocumentPicker.DocumentPickerResult;
  try {
    // .lxmc 不是注册过的类型，不按 MIME 过滤
    picked = await DocumentPicker.getDocumentAsync({ type: '*/*', copyToCacheDirectory: true, multiple: false });
  } catch (e) {
    showToast('打不开文件选择器', message(e));
    return;
  }
  const asset = picked.canceled ? null : picked.assets[0];
  if (!asset) return;
  const file = new File(asset.uri);
  try {
    const result = importLxData(parseFile(await file.bytes(), asset.name));
    const conflicts = importConflicts(result);
    if (conflicts.length) openLibraryDialog({ kind: 'import-conflict', result, names: conflicts.map((l) => l.name) });
    else finishLxImport(result, 'merge');
  } catch (e) {
    // 解压或 JSON 解析的报错对用户没有意义，换成一句人话
    showToast('导入失败', e instanceof ImportError ? e.message : '不是有效的 LX 备份文件');
  } finally {
    try {
      // 选择器复制到缓存目录的副本，读完就删
      file.delete();
    } catch {
      // 删不掉也没关系，系统会清缓存
    }
  }
}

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
