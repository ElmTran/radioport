/**
 * 音源（PRD F1）在界面上的状态：包一层 core 的 SourceManager 单例，沙箱用 modules/lx-native 的 QuickJS。
 *
 * 懒启动（TECH.md §5 第 7 条）：首屏不碰音源。三个入口谁先到谁启动，之后都是空操作：
 * - App 挂载、首屏入场结束后（features/sources/SourcesLayer）
 * - 打开音源页
 * - 第一次取链（services.ts 的 currentUrlSource）
 */
import { create } from 'zustand';

import type { UrlSource } from '@/core/music/online';
import { SourceManager, type SourceEntry, type SourcesSnapshot, type SourceState, type SourceUpdateAlert } from '@/core/source/manager';
import { ensurePlatform } from '@/platform';
import { createNativeSandbox } from '@/platform/sandbox';

type SourcesStore = SourcesSnapshot & {
  /** 还没读过列表时是 false，界面先不显示"没有音源" */
  loaded: boolean;
  /** 待显示的更新提示 */
  alert: SourceUpdateAlert | null;
};

export const useSources = create<SourcesStore>(() => ({ list: [], activeId: null, status: {}, loaded: false, alert: null }));

let manager: SourceManager | null = null;

function sources(): SourceManager {
  if (manager) return manager;
  ensurePlatform();
  const m = new SourceManager(createNativeSandbox);
  m.subscribe(() => useSources.setState(m.snapshot()));
  m.onUpdateAlert((alert) => useSources.setState({ alert }));
  useSources.setState({ ...m.snapshot(), loaded: true });
  manager = m;
  return m;
}

/** 启动当前音源；已经启动过就是空操作 */
export function startSources(): Promise<SourceState | null> {
  return sources().start();
}

/** 当前音源的取链入口。第一次调用时顺带启动音源；还没初始化好时是 null */
export function activeUrlSource(): UrlSource | null {
  const m = sources();
  void m.start();
  return m.urlSource();
}

export const importSourceScript = (script: string): SourceEntry => sources().importScript(script);
export const importSourceUrl = (url: string): Promise<SourceEntry> => sources().importUrl(url);
export const setActiveSource = (id: string): Promise<SourceState | null> => sources().setActive(id);
export const retrySource = (): Promise<SourceState | null> => sources().retry();
export const removeSource = (id: string): void => sources().remove(id);
export const setSourceUpdateAlert = (id: string, allow: boolean): void => sources().setAllowUpdateAlert(id, allow);
export const dismissSourceAlert = (): void => useSources.setState({ alert: null });

export const errorText = (err: unknown): string => (err instanceof Error ? err.message : String(err));
