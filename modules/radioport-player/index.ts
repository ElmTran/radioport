/**
 * radioport-player 本地模块的 JS 接口（Android，Media3）。语义见 src/player/types.ts，
 * App 里不直接用它，走 src/player/engine.ts。
 *
 * 播放控制都是同步函数：只是把操作按顺序投给原生的主线程，结果通过 onEvent 回来。
 * 所有事件都从一个 onEvent 发出，载荷就是 EngineEvent。
 *
 * error 事件的 code 是 Media3 的 PlaybackException.errorCodeName，比如
 * ERROR_CODE_IO_BAD_HTTP_STATUS（链接过期常见，同时带 httpStatus）、
 * ERROR_CODE_IO_NETWORK_CONNECTION_FAILED、ERROR_CODE_PARSING_CONTAINER_UNSUPPORTED；
 * 原生这边自己出错（不是播放出错）时是 ERROR_CODE_NATIVE。
 */
import { NativeModule, requireNativeModule } from 'expo';

export type NativeTrack = {
  id: string;
  url: string;
  title: string;
  artist: string;
  album?: string;
  artwork?: string;
  durationMs?: number;
  headers?: Record<string, string>;
  cacheKey?: string;
};

export type NativeLoadOptions = { autoplay: boolean; startMs: number };

export type NativeMetadata = Partial<Pick<NativeTrack, 'title' | 'artist' | 'album' | 'artwork' | 'durationMs'>>;

export type NativeCachedInfo = { cached: boolean; size: number; mime?: string | null; durationMs?: number };

export type NativeEvent =
  | { type: 'state'; id: string; status: 'idle' | 'buffering' | 'ready' | 'ended' | 'error'; playing: boolean }
  | { type: 'progress'; id: string; positionMs: number; durationMs: number; bufferedMs: number }
  | { type: 'ended'; id: string }
  | { type: 'error'; id: string; code: string; message: string; httpStatus?: number }
  | { type: 'remote'; action: 'next' | 'previous' }
  | { type: 'cached'; id: string; cacheKey: string; size: number; mime?: string | null };

type Events = {
  onEvent: (event: NativeEvent) => void;
};

declare class RadioportPlayerModule extends NativeModule<Events> {
  load(track: NativeTrack, options: NativeLoadOptions): void;
  play(): void;
  pause(): void;
  seekTo(ms: number): void;
  stop(): void;
  updateMetadata(id: string, meta: NativeMetadata): void;
  isCached(cacheKey: string): Promise<boolean>;
  getCachedInfo(cacheKey: string): Promise<NativeCachedInfo>;
  removeCached(cacheKey: string): Promise<void>;
  uploadCached(cacheKey: string, putUrl: string, headers: Record<string, string>): Promise<void>;
  isUnmeteredNetwork(): Promise<boolean>;
  setCacheLimit(bytes: number): Promise<void>;
  getCacheSize(): Promise<number>;
  clearCache(): Promise<void>;
}

export default requireNativeModule<RadioportPlayerModule>('RadioportPlayer');
