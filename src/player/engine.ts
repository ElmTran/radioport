/**
 * Engine 的实现（契约见 ./types.ts），底下是原生模块 modules/radioport-player（Media3）。
 *
 * 原生的播放控制只是把操作按顺序投给主线程，所以 load 不等播放器准备好就返回；
 * 准备结果、出错都通过事件回来（state / error）。
 * 原生事件只订阅一次，再分发给这里登记的监听者。
 */
import Native, { type NativeEvent } from '../../modules/radioport-player';
import type { Engine, EngineEvent } from './types';

// 原生事件和 EngineEvent 是同一个形状；两边有一边改了这里会编译不过
const toEngineEvent = (e: NativeEvent): EngineEvent => e;

const listeners = new Set<(e: EngineEvent) => void>();
let subscribed = false;

function subscribe() {
  if (subscribed) return;
  subscribed = true;
  // 整个 App 生命周期只订阅这一次，不移除
  Native.addListener('onEvent', (raw) => {
    const e = toEngineEvent(raw);
    for (const fn of [...listeners]) {
      try {
        fn(e);
      } catch (err) {
        console.error('播放器事件处理出错', err);
      }
    }
  });
}

export const engine: Engine = {
  async load(track, opts) {
    Native.load(track, { autoplay: opts?.autoplay ?? true, startMs: opts?.startMs ?? 0 });
  },
  play: () => Native.play(),
  pause: () => Native.pause(),
  seekTo: (ms) => Native.seekTo(ms),
  stop: () => Native.stop(),
  updateMetadata: (id, meta) => Native.updateMetadata(id, meta),
  isCached: (cacheKey) => Native.isCached(cacheKey),
  getCachedInfo: (cacheKey) => Native.getCachedInfo(cacheKey),
  removeCached: (cacheKey) => Native.removeCached(cacheKey),
  uploadCached: (cacheKey, putUrl, headers) => Native.uploadCached(cacheKey, putUrl, headers),
  isUnmeteredNetwork: () => Native.isUnmeteredNetwork(),
  setCacheLimit(bytes) {
    Native.setCacheLimit(bytes).catch((err: unknown) => console.error('设置缓存上限失败', err));
  },
  getCacheSize: () => Native.getCacheSize(),
  clearCache: () => Native.clearCache(),
  addListener(fn) {
    subscribe();
    listeners.add(fn);
    return () => {
      listeners.delete(fn);
    };
  },
};
