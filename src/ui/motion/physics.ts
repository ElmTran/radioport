/**
 * 跟手动效的纯计算：松手判定、橡皮筋、弹簧接力的速度换算。
 * 全部是 worklet，可以在 UI 线程的手势回调里直接调用，也能在 Node 里测试。
 *
 * 单位约定：位置用 px 或 0–1 进度；速度在这里一律是 px/ms（和 DESIGN.md §7.5、示例一致）。
 * RNGH 的 velocityX/Y 是 px/s，进来先用 perMs() 换算。
 */
import { release, rubberBand } from '../tokens';

export function clamp(v: number, min: number, max: number): number {
  'worklet';
  return v < min ? min : v > max ? max : v;
}

export function lerp(a: number, b: number, t: number): number {
  'worklet';
  return a + (b - a) * t;
}

/** px/s → px/ms */
export function perMs(velocityPxPerSecond: number): number {
  'worklet';
  return velocityPxPerSecond / 1000;
}

/** 超出 [min, max] 的部分按系数衰减，用于拖过头时的阻尼 */
// 默认值都写在函数体里：worklet 插件不捕获默认参数里引用的外部变量，UI 线程上会是 undefined
export function rubber(v: number, min: number, max: number, kArg?: number): number {
  'worklet';
  const k = kArg ?? rubberBand;
  if (v < min) return min + (v - min) * k;
  if (v > max) return max + (v - max) * k;
  return v;
}

/**
 * 把手指速度（px/ms）换算成进度速度（进度/秒），交给 withSpring 的 velocity。
 * travel 是"拖满"对应的像素；sign 为 -1 表示手指往负方向走时进度增加（比如上拉展开）。
 */
export function progressVelocity(vPxPerMs: number, travel: number, sign: 1 | -1 = 1): number {
  'worklet';
  return (sign * vPxPerMs * 1000) / travel;
}

/**
 * 进度型手势的松手判定（展开、收起、歌词、面板、推入页返回）。
 *
 * - towardOpen：手指往"打开"方向的速度，px/ms，正值表示朝打开方向
 * - progress：当前进度 0–1
 * - velocity：速度阈值；超过就按方向完成
 * - position：速度不够时，进度超过它就打开
 *
 * 返回 true 表示停在打开态（1），false 停在关闭态（0）。
 */
export function settleOpen(towardOpen: number, progress: number, velocity: number, position: number): boolean {
  'worklet';
  if (towardOpen > velocity) return true;
  if (towardOpen < -velocity) return false;
  return progress > position;
}

/**
 * 左右切歌的判定（I4）。dx 为当前位移（px），vx 为速度（px/ms）。
 * 返回 1 = 下一首（往左甩），-1 = 上一首，0 = 回位。
 * 反向速度超过 reverse 时不切，避免"甩过去又拉回来"被误判。
 */
export function settleSwipe(
  dx: number,
  vx: number,
  cfgArg?: { velocity: number; distance: number; reverse?: number },
): -1 | 0 | 1 {
  'worklet';
  const cfg = cfgArg ?? release.swipeTrack;
  const reverse = cfg.reverse ?? Infinity;
  if ((dx < -cfg.distance || vx < -cfg.velocity) && vx <= reverse) return 1;
  if ((dx > cfg.distance || vx > cfg.velocity) && vx >= -reverse) return -1;
  return 0;
}

export type PlayerDrag = 'lyr' | 'swipe' | 'close';

/**
 * 播放页的拖动方向：上拉看歌词、左右切歌、下拉收起。歌词打开时只认竖向（上下都是拖歌词）。
 * dx、dy 是手指相对按下点的位移（px）。返回 null 表示这次还定不下来，等下一个事件。
 */
export function playerDragKind(dx: number, dy: number, lyricsShown: boolean): PlayerDrag | null {
  'worklet';
  if (dx === 0 && dy === 0) return null;
  const horizontal = Math.abs(dx) > Math.abs(dy);
  if (lyricsShown) return horizontal ? null : 'lyr';
  if (horizontal) return 'swipe';
  return dy < 0 ? 'lyr' : 'close';
}

/**
 * tab 翻页：按速度投射一段时间后的位置，取最近的页，并限制最多翻一页。
 * value 为当前页位置（可以是小数），vPagesPerSecond 为页/秒。
 */
export function settlePage(value: number, vPagesPerSecond: number, from: number, count: number): number {
  'worklet';
  const projected = value + vPagesPerSecond * release.pager.projection;
  const lo = Math.max(0, from - 1);
  const hi = Math.min(count - 1, from + 1);
  return clamp(Math.round(projected), lo, hi);
}

/**
 * 列表视差（DESIGN.md §7.5）：根据封面中心离视口中心的距离，算出图片在裁切框里的反向位移。
 * 结果在 ±overscan × 高度之间，不会露边。
 */
export function parallaxOffset(itemCenterY: number, viewportHeight: number, itemHeight: number, overscan: number): number {
  'worklet';
  const half = viewportHeight / 2;
  const k = clamp((itemCenterY - half) / (half + itemHeight / 2), -1, 1);
  return -k * itemHeight * overscan;
}

/**
 * 共享元素（I3）：在缩略图矩形和整屏之间插值。
 * 容器非等比缩放，内层用反向缩放保持正方形封面不变形。
 */
export type Rect = { x: number; y: number; width: number; height: number };

export function sharedElementFrame(from: Rect, to: Rect, t: number): Rect {
  'worklet';
  return {
    x: lerp(from.x, to.x, t),
    y: lerp(from.y, to.y, t),
    width: lerp(from.width, to.width, t),
    height: lerp(from.height, to.height, t),
  };
}

/** I3 播放页文字在进度 start 之后才开始淡入，返回 0–1 */
export function lateFade(t: number, start: number): number {
  'worklet';
  return clamp((t - start) / (1 - start), 0, 1);
}

// ---------------------------------------------------------------- 3D（DESIGN.md §7.8）

/**
 * 按住时朝手指倾斜：按在右边，右边往里压（rotateY 为正）；按在上边，上边往里压（rotateX 为正）。
 * x、y 是手指在元素里的位置，返回角度（度）。
 */
export function tiltToward(x: number, y: number, w: number, h: number, max: number): { rx: number; ry: number } {
  'worklet';
  if (w <= 0 || h <= 0) return { rx: 0, ry: 0 };
  const nx = clamp(x / w, 0, 1) - 0.5;
  const ny = clamp(y / h, 0, 1) - 0.5;
  return { rx: -ny * 2 * max, ry: nx * 2 * max };
}

/**
 * 立方体切歌：边长 W 的立方体绕竖直轴转，每个面平移 offset（当前面是 swipeX，下一首 W + swipeX，上一首 -W + swipeX）。
 *
 * Android 上 RN 把 transformOrigin 折进矩阵再拆成 View 的属性，深度方向的平移会丢（View 没有 z 平移），
 * 所以不能“绕公共边转”。改成每个面绕自己的中心转 angle，再把中心放到真立方体投影的位置 x，
 * 并按它离屏幕的远近缩放 scale 来代替推远。perspective 是视点距离（dp）。
 */
export function cubeFace(offset: number, width: number, perspective: number): { angle: number; x: number; scale: number } {
  'worklet';
  if (width <= 0) return { angle: 0, x: 0, scale: 1 };
  const a = (clamp(offset / width, -1, 1) * Math.PI) / 2;
  const half = width / 2;
  const z = half * (Math.cos(a) - 1); // <= 0，往屏幕里
  const scale = perspective / (perspective - z);
  return { angle: (a * 180) / Math.PI, x: half * Math.sin(a) * scale, scale };
}

/**
 * 歌词滚筒：离中心 d 像素的行在半径 r 的圆柱面上。返回绕 X 轴的角度（度，下面的行下沿往里倒为负）、
 * 把行拉回圆柱投影位置要补的 translateY、代替推远的缩放，和随角度变暗的系数。转过 90° 的行看不见。
 */
export function drumLine(d: number, r: number, perspective: number): { rx: number; dy: number; scale: number; fade: number } {
  'worklet';
  if (r <= 0) return { rx: 0, dy: 0, scale: 1, fade: 1 };
  const theta = clamp(d / r, -Math.PI / 2, Math.PI / 2);
  // 同样没有 z 平移：越往圆柱后面的行越远，用缩放代替
  const z = r * (Math.cos(theta) - 1);
  return { rx: (-theta * 180) / Math.PI, dy: r * Math.sin(theta) - d, scale: perspective / (perspective - z), fade: Math.max(0, Math.cos(theta)) };
}
