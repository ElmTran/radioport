import { describe, expect, it } from '@jest/globals';

import {
  cubeFace,
  drumLine,
  lateFade,
  parallaxOffset,
  perMs,
  playerDragKind,
  progressVelocity,
  rubber,
  settleOpen,
  settlePage,
  settleSwipe,
  sharedElementFrame,
  tiltToward,
} from '@/ui/motion/physics';
import { release } from '@/ui/tokens';

describe('playerDragKind', () => {
  it('封面状态：上滑看歌词，左右切歌，下拉收起', () => {
    expect(playerDragKind(0, -12, false)).toBe('lyr');
    expect(playerDragKind(-12, 0, false)).toBe('swipe');
    expect(playerDragKind(12, 0, false)).toBe('swipe');
    expect(playerDragKind(0, 12, false)).toBe('close');
  });

  it('按位移大的方向判定，斜着滑也一样', () => {
    expect(playerDragKind(-20, -6, false)).toBe('swipe');
    expect(playerDragKind(6, -20, false)).toBe('lyr');
    expect(playerDragKind(6, 20, false)).toBe('close');
  });

  it('没有位移时定不下来，不能落到下拉收起', () => {
    expect(playerDragKind(0, 0, false)).toBeNull();
    expect(playerDragKind(0, 0, true)).toBeNull();
  });

  it('歌词打开时：上下都是拖歌词，横向继续等', () => {
    expect(playerDragKind(0, -12, true)).toBe('lyr');
    expect(playerDragKind(0, 12, true)).toBe('lyr');
    expect(playerDragKind(-20, 3, true)).toBeNull();
  });
});

describe('settleOpen', () => {
  const { velocity, position } = release.openPlayer;

  it('速度超过阈值时按方向完成，不管位置', () => {
    expect(settleOpen(0.5, 0.05, velocity, position)).toBe(true);
    expect(settleOpen(-0.5, 0.95, velocity, position)).toBe(false);
  });

  it('速度不够时按位置决定', () => {
    expect(settleOpen(0.1, 0.4, velocity, position)).toBe(true);
    expect(settleOpen(0.1, 0.3, velocity, position)).toBe(false);
    expect(settleOpen(-0.2, 0.5, velocity, position)).toBe(true);
  });
});

describe('settleSwipe', () => {
  it('往左甩切下一首，往右甩切上一首', () => {
    expect(settleSwipe(-20, -0.6)).toBe(1);
    expect(settleSwipe(20, 0.6)).toBe(-1);
  });

  it('拖过 100px 也切，即使速度为零', () => {
    expect(settleSwipe(-120, 0)).toBe(1);
    expect(settleSwipe(120, 0)).toBe(-1);
  });

  it('拖过去又往回拉（反向速度大）时不切', () => {
    expect(settleSwipe(-150, 0.3)).toBe(0);
    expect(settleSwipe(150, -0.3)).toBe(0);
  });

  it('小幅慢拖回位', () => {
    expect(settleSwipe(-40, -0.1)).toBe(0);
  });
});

describe('settlePage', () => {
  it('最多翻一页', () => {
    expect(settlePage(0.2, 20, 0, 3)).toBe(1);
    expect(settlePage(1.0, -20, 1, 3)).toBe(0);
  });

  it('不越界', () => {
    expect(settlePage(-0.1, -5, 0, 3)).toBe(0);
    expect(settlePage(2.1, 5, 2, 3)).toBe(2);
  });

  it('没有速度时取最近的页', () => {
    expect(settlePage(0.6, 0, 0, 3)).toBe(1);
    expect(settlePage(0.4, 0, 0, 3)).toBe(0);
  });
});

describe('rubber', () => {
  it('范围内不变，超出部分按 0.35 衰减', () => {
    expect(rubber(0.5, 0, 1)).toBe(0.5);
    expect(rubber(1.2, 0, 1)).toBeCloseTo(1.07);
    expect(rubber(-0.2, 0, 1)).toBeCloseTo(-0.07);
  });
});

describe('速度换算', () => {
  it('px/s 转 px/ms', () => {
    expect(perMs(1200)).toBe(1.2);
  });

  it('上拉 560px 展开时，-0.56 px/ms 等于每秒 1 个进度', () => {
    expect(progressVelocity(-0.56, 560, -1)).toBeCloseTo(1);
  });
});

describe('parallaxOffset', () => {
  it('在视口中心时不偏移', () => {
    expect(parallaxOffset(400, 800, 200, 0.07)).toBeCloseTo(0);
  });

  it('偏移不超过 overscan', () => {
    const max = 200 * 0.07;
    expect(Math.abs(parallaxOffset(-1000, 800, 200, 0.07))).toBeLessThanOrEqual(max + 1e-9);
    expect(Math.abs(parallaxOffset(5000, 800, 200, 0.07))).toBeLessThanOrEqual(max + 1e-9);
  });

  it('在视口下方时往上移（反向）', () => {
    expect(parallaxOffset(700, 800, 200, 0.07)).toBeLessThan(0);
  });
});

describe('共享元素', () => {
  const thumb = { x: 22, y: 764, width: 44, height: 44 };
  const screen = { x: 0, y: 0, width: 390, height: 844 };

  it('两端分别等于起点和终点', () => {
    expect(sharedElementFrame(thumb, screen, 0)).toEqual(thumb);
    expect(sharedElementFrame(thumb, screen, 1)).toEqual(screen);
  });

  it('文字在 55% 之后才淡入', () => {
    expect(lateFade(0.5, 0.55)).toBe(0);
    expect(lateFade(1, 0.55)).toBe(1);
    expect(lateFade(0.775, 0.55)).toBeCloseTo(0.5);
  });
});

describe('3D', () => {
  it('按住哪边，哪边往里压', () => {
    expect(tiltToward(100, 50, 100, 100, 8)).toEqual({ rx: -0, ry: 8 });
    expect(tiltToward(0, 50, 100, 100, 8)).toEqual({ rx: -0, ry: -8 });
    expect(tiltToward(50, 0, 100, 100, 8).rx).toBe(8);
    expect(tiltToward(50, 100, 100, 100, 8).rx).toBe(-8);
    expect(tiltToward(50, 50, 100, 100, 8)).toEqual({ rx: -0, ry: 0 });
    // 手指滑到框外不超过最大角度；没量到尺寸时不倾斜
    expect(tiltToward(300, -50, 100, 100, 8)).toEqual({ rx: 8, ry: 8 });
    expect(tiltToward(10, 10, 0, 0, 8)).toEqual({ rx: 0, ry: 0 });
  });

  it('立方体：转开的面绕自己的中心转，位置和大小按真立方体投影算', () => {
    const W = 400;
    const P = 1200;
    expect(cubeFace(0, W, P)).toEqual({ angle: 0, x: 0, scale: 1 });
    const cur = cubeFace(-200, W, P);
    const next = cubeFace(W - 200, W, P);
    expect(cur.angle).toBeCloseTo(-45);
    expect(next.angle).toBeCloseTo(45);
    // 两个面对称地分在两边，一样远
    expect(cur.x).toBeCloseTo(-next.x);
    expect(cur.scale).toBeCloseTo(next.scale);
    expect(cur.scale).toBeLessThan(1);
    // 转到侧面时贴着左边缘，被推得更远
    const gone = cubeFace(-W, W, P);
    expect(gone.angle).toBeCloseTo(-90);
    expect(gone.scale).toBeCloseTo(P / (P + W / 2));
    expect(gone.x).toBeCloseTo((-W / 2) * gone.scale);
    expect(cubeFace(-3 * W, W, P).angle).toBeCloseTo(-90);
  });

  it('滚筒：中心的行不转，越远转得越多、越暗，超过 90° 就看不见', () => {
    expect(drumLine(0, 200, 900)).toEqual({ rx: -0, dy: 0, scale: 1, fade: 1 });
    const below = drumLine(100, 200, 900);
    expect(below.rx).toBeLessThan(0);
    expect(below.dy).toBeLessThan(0); // 往中心收
    expect(below.fade).toBeCloseTo(Math.cos(0.5));
    expect(below.scale).toBeLessThan(1);
    const above = drumLine(-100, 200, 900);
    expect(above.rx).toBeCloseTo(-below.rx);
    expect(above.dy).toBeCloseTo(-below.dy);
    expect(drumLine(1000, 200, 900).rx).toBeCloseTo(-90);
    expect(drumLine(1000, 200, 900).fade).toBeCloseTo(0);
  });
});
