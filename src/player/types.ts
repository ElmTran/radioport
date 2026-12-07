/**
 * 原生播放器（modules/radioport-player，Media3）的 JS 接口契约。
 *
 * store/player.ts 只依赖这里定义的 Engine，实现在 src/player/engine.ts。
 * 队列、播放模式、取链都在 JS；播放器只负责"把当前这一首播出来"，
 * 以及把通知栏、锁屏、耳机按键的上一首 / 下一首转成 remote 事件交回 JS。
 */

export type EngineTrack = {
  /** 歌曲 id（`${source}_${songId}`）。事件里原样带回，JS 用它丢掉过期事件 */
  id: string;
  url: string;
  title: string;
  artist: string;
  album?: string;
  /** 封面链接。多数平台要播放时才取到，晚到时用 updateMetadata 补 */
  artwork?: string;
  /** 平台给的时长。播放器拿到真实时长之前，通知栏进度条先用它 */
  durationMs?: number;
  /** 请求音频时额外带的头。没给 User-Agent 时用默认的桌面浏览器 UA */
  headers?: Record<string, string>;
  /**
   * 音频缓存的 key（比如 `kw_123_320k`）。播放链接每次取都不一样，
   * 所以缓存不能按 URL 存。没给时不缓存这一首。
   */
  cacheKey?: string;
};

export type EngineStatus = 'idle' | 'buffering' | 'ready' | 'ended' | 'error';

export type EngineCachedInfo = { cached: boolean; size: number; mime?: string | null; durationMs?: number };

export type EngineEvent =
  /** 状态变化。playing 为 true 表示正在出声（ready 且没暂停） */
  | { type: 'state'; id: string; status: EngineStatus; playing: boolean }
  /** 正在播放时大约每 250ms 一次；暂停、seek 后也会立即发一次 */
  | { type: 'progress'; id: string; positionMs: number; durationMs: number; bufferedMs: number }
  /** 自然播完 */
  | { type: 'ended'; id: string }
  /** 播放失败。httpStatus 有值时是请求音频返回的状态码（链接过期常见 403/404） */
  | { type: 'error'; id: string; code: string; message: string; httpStatus?: number }
  /** 通知栏、锁屏、耳机发来的切歌请求，由 JS 决定下一首是谁 */
  | { type: 'remote'; action: 'next' | 'previous' }
  /** 后台 CacheWriter 已将整首音频完整写入本地缓存 */
  | { type: 'cached'; id: string; cacheKey: string; size: number; mime?: string | null };

export interface Engine {
  /** 换成这一首。autoplay 为 false 时只准备不播放（启动时恢复会话用） */
  load(track: EngineTrack, opts?: { autoplay?: boolean; startMs?: number }): Promise<void>;
  play(): void;
  pause(): void;
  seekTo(ms: number): void;
  /** 停止播放并移除通知 */
  stop(): void;
  /** 更新当前这一首在通知栏和锁屏上的信息。id 不是当前曲时忽略 */
  updateMetadata(id: string, meta: Partial<Pick<EngineTrack, 'title' | 'artist' | 'album' | 'artwork' | 'durationMs'>>): void;
  /** 这首是否已经完整缓存。完整缓存时可以不取链直接播 */
  isCached(cacheKey: string): Promise<boolean>;
  /** 读取缓存详情（是否完整、字节数、容器 MIME） */
  getCachedInfo(cacheKey: string): Promise<EngineCachedInfo>;
  /** 删除某个 key 的本地缓存。命中脏缓存（试听片段、广告）后用它清掉，下次重新取链 */
  removeCached(cacheKey: string): Promise<void>;
  /** 原生零拷贝流式 PUT：从本地缓存直接上传到预签名 URL */
  uploadCached(cacheKey: string, putUrl: string, headers: Record<string, string>): Promise<void>;
  /** 当前是否在不计费网络（Wi-Fi）下 */
  isUnmeteredNetwork(): Promise<boolean>;
  /** 音频缓存上限，字节。超出时按最近最少使用淘汰 */
  setCacheLimit(bytes: number): void;
  getCacheSize(): Promise<number>;
  clearCache(): Promise<void>;
  addListener(fn: (e: EngineEvent) => void): () => void;
}
