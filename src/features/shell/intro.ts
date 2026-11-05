/**
 * I1 首屏入场：整页淡入并轻微上浮（DESIGN.md §7.5 的简化版）。
 * 示例里是逐个元素错开 50ms；这里先做整页，真机上看过再决定要不要拆到每个 tile。
 */
import { useEffect } from 'react';
import { Easing, useAnimatedStyle, useSharedValue, withDelay, withTiming } from 'react-native-reanimated';

import { useTheme } from '@/ui/theme';
import { choreography, curve, reducedMotionFade } from '@/ui/tokens';

const { rise, riseDistance, firstDelay } = choreography.intro;
const ease = Easing.bezier(...curve);

export function useIntro() {
  const { reducedMotion } = useTheme();
  const t = useSharedValue(0);

  useEffect(() => {
    t.set(
      reducedMotion
        ? withTiming(1, { duration: reducedMotionFade })
        : withDelay(firstDelay, withTiming(1, { duration: rise, easing: ease })),
    );
    // 只在首次挂载时播放
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return useAnimatedStyle(() => ({
    opacity: t.value,
    transform: [{ translateY: reducedMotion ? 0 : (1 - t.value) * riseDistance }],
  }));
}
