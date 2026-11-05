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
  // 包装回调必须也是 worklet：springTo 常在 JS 线程（useEffect）里调用，普通箭头函数会变成
  // 远程函数，动画结束时 UI 线程同步调用它会让 App 直接崩溃（真机上打开面板就闪退）
  const done = onDone
    ? (f?: boolean) => {
        'worklet';
        onDone(!!f);
      }
    : undefined;
  if (reduced) {
    sv.value = withTiming(target, { duration: 0 }, done);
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
    done,
  );
}
