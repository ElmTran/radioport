/**
 * 和 lx 的 toNewMusicInfo / toOldMusicInfo 做差分测试。
 * 期望值由 tests/fixtures/gen-convert.mjs 用 lx 源码算出，不要手改 convert.json。
 */
import { describe, expect, it } from '@jest/globals';

import { toNewMusicInfo, toOldMusicInfo } from '@/core/music/convert';
import type { MusicInfo } from '@/core/types/music';

import cases from '../fixtures/convert.json';

/** JSON 里没有 undefined；比较前把我们的结果也走一遍 JSON */
const plain = (v: unknown) => JSON.parse(JSON.stringify(v));

describe('toNewMusicInfo / toOldMusicInfo（对照 lx）', () => {
  for (const c of cases) {
    it(`${c.input.source}：${c.input.name}`, () => {
      const input = structuredClone(c.input);
      const n = toNewMusicInfo(input);
      expect(plain(n)).toEqual(c.newInfo);
      expect(plain(toOldMusicInfo(c.newInfo as unknown as MusicInfo))).toEqual(c.back);
      // 不修改入参
      expect(input).toEqual(c.input);
    });
  }

  it('kg 的 id 是 songmid_hash', () => {
    const kg = cases.find((c) => c.input.source === 'kg');
    expect(kg?.newInfo.id).toBe('65_ABCDEF0123');
  });
});
