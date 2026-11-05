/**
 * Engine 的实现（契约见 ./types.ts）。
 *
 * 占位：Media3 模块（modules/radioport-player）写好后替换成真实实现。
 */
import type { Engine } from './types';

const notReady = () => {
  throw new Error('播放器还没接上');
};

export const engine: Engine = {
  load: async () => notReady(),
  play: notReady,
  pause: notReady,
  seekTo: notReady,
  stop: () => {},
  updateMetadata: () => {},
  isCached: async () => false,
  setCacheLimit: () => {},
  getCacheSize: async () => 0,
  clearCache: async () => {},
  addListener: () => () => {},
};
