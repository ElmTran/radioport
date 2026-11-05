/**
 * 跟手弹簧：松手后从当前位置和速度出发弹到目标（DESIGN.md §7.5 的主弹簧）。
 * 减少动效时直接到位。全部是 worklet，可以在手势回调里调用。
 */
import { withSpring, withTiming, type SharedValue } from 'react-native-reanimated';

import { spring, type SpringParams } from '../tokens';

/**
 * 弹到 target。velocity 的单位是"值/秒"（和 withSpring 一致）。
 * 进度型的值（0–1）用 physics.progressVelocity 换算；像素型的值直接传 px/s。
 */
export function springTo(
  sv: SharedValue<number>,
  target: number,
  velocity: number,
  reduced: boolean,
  params: SpringParams = spring.main,
  onDone?: (finished: boolean) => void,
): void {
  'worklet';
  if (reduced) {
    sv.value = withTiming(target, { duration: 0 }, onDone ? (f) => onDone(!!f) : undefined);
    return;
  }
  sv.value = withSpring(
    target,
    {
      stiffness: params.stiffness,
      damping: params.damping,
      mass: params.mass,
      velocity,
      // 示例里收尾阈值约 0.0008，Reanimated 用相对能量，取一个同量级的值
      energyThreshold: 6e-9,
    },
    onDone ? (f) => onDone(!!f) : undefined,
  );
}
