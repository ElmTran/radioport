/**
 * 推入页（歌单详情、音源）：从右侧滑入，任意位置向右拖回，下层反向平移 0.28 倍并压暗（DESIGN.md §7.5）。
 * 页面里能左右滑的列表行（SwipeRow）先认领手势：通过 PushGestureContext 拿到这里的 pan，挡住它。
 */
import { createContext, useEffect, type ReactNode } from 'react';
import { StyleSheet, useWindowDimensions } from 'react-native';
import { GestureDetector, usePanGesture, type PanGesture } from 'react-native-gesture-handler';
import Animated, { useAnimatedStyle, useSharedValue, type SharedValue } from 'react-native-reanimated';
import { scheduleOnRN } from 'react-native-worklets';

import { clamp, perMs, progressVelocity, settleOpen } from '@/ui/motion/physics';
import { springTo } from '@/ui/motion/spring';
import { useTheme } from '@/ui/theme';
import { choreography, photo, release } from '@/ui/tokens';

type Props = {
  children: ReactNode;
  onClosed: () => void;
  /** 由外层传入，用来驱动下层的视差和压暗 */
  progress: SharedValue<number>;
  /** 外部请求关闭（比如返回键、返回按钮）时置为 true */
  closing: boolean;
};

export const PushGestureContext = createContext<PanGesture | null>(null);

export function PushPage({ children, onClosed, progress, closing }: Props) {
  const { width } = useWindowDimensions();
  const { colors, reducedMotion } = useTheme();

  useEffect(() => {
    springTo(progress, closing ? 0 : 1, 0, reducedMotion, undefined, (done) => {
      'worklet';
      if (done && closing) scheduleOnRN(onClosed);
    });
  }, [closing, progress, reducedMotion, onClosed]);

  const pan = usePanGesture({
    activeOffsetX: release.slop,
    failOffsetY: [-release.slop, release.slop],
    onUpdate: (e) => {
      'worklet';
      progress.set(clamp(1 - e.translationX / width, 0, 1));
    },
    onDeactivate: (e) => {
      'worklet';
      const vx = perMs(e.velocityX);
      const stay = settleOpen(-vx, progress.value, release.pushBack.velocity, release.pushBack.position);
      springTo(progress, stay ? 1 : 0, progressVelocity(vx, width, -1), reducedMotion, undefined, (done) => {
        'worklet';
        if (done && !stay) scheduleOnRN(onClosed);
      });
    },
  });

  const page = useAnimatedStyle(() => ({ transform: [{ translateX: (1 - progress.value) * width }] }));

  return (
    <GestureDetector gesture={pan}>
      <Animated.View style={[StyleSheet.absoluteFill, { backgroundColor: colors.bg }, page]}>
        <PushGestureContext value={pan}>{children}</PushGestureContext>
      </Animated.View>
    </GestureDetector>
  );
}

/** 下层：反向平移 + 压暗 */
export function useUnderStyle(progress: SharedValue<number>) {
  const { width } = useWindowDimensions();
  return useAnimatedStyle(() => ({
    transform: [{ translateX: -progress.value * width * choreography.push.underParallax }],
  }));
}

export function UnderDim({ progress }: { progress: SharedValue<number> }) {
  const style = useAnimatedStyle(() => ({ opacity: progress.value * photo.pushDim }));
  return <Animated.View pointerEvents="none" style={[StyleSheet.absoluteFill, styles.dim, style]} />;
}

export function usePushProgress() {
  return useSharedValue(0);
}

const styles = StyleSheet.create({
  dim: { backgroundColor: '#000' },
});
