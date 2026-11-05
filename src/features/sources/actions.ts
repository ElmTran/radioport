/**
 * 音源页的对话框和导入动作。对话框画在全局的 SourcesLayer 里（在播放页和面板之上），
 * 这样从音源页之外弹出的更新提示也能显示。
 */
import * as DocumentPicker from 'expo-document-picker';
import { File } from 'expo-file-system';
import { create } from 'zustand';

import { MAX_SCRIPT_LENGTH, type SourceUpdateAlert } from '@/core/source/manager';
import { ScriptInfoError } from '@/core/source/script-info';
import { usePlayer } from '@/store/player';
import { errorText, importSourceScript, importSourceUrl, useSources } from '@/store/sources';

export type SourceDialog = { kind: 'url' } | { kind: 'remove'; id: string } | { kind: 'alert'; alert: SourceUpdateAlert };

type DialogStore = {
  dialog: SourceDialog | null;
  /** 正在播放关闭动画；动画结束后 clear() */
  closing: boolean;
  open(d: SourceDialog): void;
  close(): void;
  clear(): void;
};

export const useSourceDialog = create<DialogStore>((set) => ({
  dialog: null,
  closing: false,
  open: (dialog) => set({ dialog, closing: false }),
  close: () => set((s) => (s.dialog ? { closing: true } : s)),
  clear: () => set({ dialog: null, closing: false }),
}));

const toast = (text: string, sub?: string) => usePlayer.getState().showToast(text, sub);

/** 提示条只有一行，错误信息要短 */
const importError = (e: unknown) => (e instanceof ScriptInfoError ? '不是有效的音源脚本' : errorText(e));

export const sourceName = (id: string): string => useSources.getState().list.find((e) => e.id === id)?.info.name ?? '音源';

function imported(name: string, id: string) {
  const active = useSources.getState().activeId === id;
  toast(`已导入「${name}」`, active ? '已启用，正在初始化' : '点一下就能切换过去');
}

/** 选一个本地 .js 文件导入。用户取消时返回 false */
export async function importFromFile(): Promise<boolean> {
  let picked: DocumentPicker.DocumentPickerResult;
  try {
    // .js 在不同文件管理器里的 MIME 不统一（text/javascript、application/javascript、octet-stream），不按类型过滤
    picked = await DocumentPicker.getDocumentAsync({ type: '*/*', copyToCacheDirectory: true, multiple: false });
  } catch (e) {
    toast('打不开文件选择器', errorText(e));
    return false;
  }
  const asset = picked.canceled ? null : picked.assets[0];
  if (!asset) return false;
  const file = new File(asset.uri);
  try {
    if ((asset.size ?? 0) > MAX_SCRIPT_LENGTH) throw new Error('脚本太大');
    const entry = importSourceScript(await file.text());
    imported(entry.info.name, entry.id);
    return true;
  } catch (e) {
    toast('导入失败', importError(e));
    return false;
  } finally {
    try {
      // 选择器复制到缓存目录的副本，读完就删
      file.delete();
    } catch {
      // 删不掉也没关系，系统会清缓存
    }
  }
}

/** 从链接下载并导入。成功返回 true */
export async function importFromUrl(url: string): Promise<boolean> {
  try {
    const entry = await importSourceUrl(url);
    imported(entry.info.name, entry.id);
    return true;
  } catch (e) {
    toast('导入失败', importError(e));
    return false;
  }
}
