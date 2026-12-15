import { File, Paths } from 'expo-file-system';

import type { AppUpdate } from '@/core/update';
import RadioportSystem from '../../modules/radioport-system';

// 对应 RadioportSystem 的私有缓存路径，不需要外部存储权限。
const apk = () => new File(Paths.cache, 'radioport-update.apk');

export function clearUpdateFile(): void {
  try {
    const file = apk();
    if (file.exists) file.delete();
  } catch {
    // 清理缓存失败不能阻止启动，下次下载会覆盖。
  }
}

export async function downloadUpdate(update: AppUpdate, signal: AbortSignal, progress: (percent: number) => void): Promise<void> {
  const file = await File.downloadFileAsync(update.url, apk(), {
    idempotent: true,
    signal,
    onProgress: ({ bytesWritten }) => progress(Math.min(100, Math.floor((bytesWritten / update.size) * 100))),
  });
  if (file.size !== update.size) throw new Error('安装包大小不符');
}

export function installUpdate(update: AppUpdate) {
  return RadioportSystem.installUpdate(update.version, update.sha256);
}

export function openInstallSettings(): Promise<void> {
  return RadioportSystem.openInstallSettings();
}
