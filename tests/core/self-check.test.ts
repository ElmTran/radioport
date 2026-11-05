/**
 * 开发页"加密自检"的逻辑本身要对：用 Node 版 platform 跑，应该全部通过。
 * 真机上跑同一段代码，就是在核对 Kotlin 实现（modules/lx-native）。
 */
import { expect, it } from '@jest/globals';

import { setPlatform } from '@/core/platform';
import { runSelfCheck } from '@/platform/self-check';

import { createNodePlatform } from '../support/node-platform';

it('Node 版 platform 通过全部自检项', () => {
  setPlatform(createNodePlatform());
  const results = runSelfCheck();
  expect(results.length).toBeGreaterThan(15);
  expect(results.filter((r) => !r.ok)).toEqual([]);
});
