/**
 * tokens 的一致性检查：值和 DESIGN.md §7 对得上，弹簧不回弹，深浅两套键一致。
 */
import { describe, expect, it } from '@jest/globals';

import { dampingRatio, palettes, photoFade, release, spring } from '@/ui/tokens';

describe('colors', () => {
  it('深浅两套 palette 的键完全一致', () => {
    expect(Object.keys(palettes.light).sort()).toEqual(Object.keys(palettes.dark).sort());
  });

  it('强调色符合 DESIGN.md §7.1', () => {
    expect(palettes.dark.accent).toBe('#e0663a');
    expect(palettes.light.accent).toBe('#607a96');
  });

  it('照片渐变的停靠点单调递增，并且在 0–1 之间', () => {
    for (const fade of [photoFade.bottom, photoFade.top]) {
      const locs = fade.stops.map(([l]) => l);
      expect([...locs].sort((a, b) => a - b)).toEqual(locs);
      for (const [l, a] of fade.stops) {
        expect(l).toBeGreaterThanOrEqual(0);
        expect(l).toBeLessThanOrEqual(1);
        expect(a).toBeGreaterThanOrEqual(0);
        expect(a).toBeLessThanOrEqual(1);
      }
    }
  });
});

describe('motion', () => {
  it('弹簧阻尼高，基本不回弹（DESIGN.md §2.4）', () => {
    expect(dampingRatio(spring.main)).toBeGreaterThan(0.98);
    expect(dampingRatio(spring.lyric)).toBeGreaterThan(0.98);
  });

  it('松手阈值和示例一致', () => {
    expect(release.openPlayer).toMatchObject({ travel: 560, velocity: 0.35 });
    expect(release.swipeTrack.velocity).toBe(0.45);
    expect(release.lyrics.travel).toBe(420);
  });
});
