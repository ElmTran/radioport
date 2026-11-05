/**
 * 按压反馈：按下时内容淡到 0.6，160ms，主曲线。只动 opacity，在 UI 线程跑。
 * 和示例 `.row:active .row-text { opacity: 0.6 }` 一致。
 */
import type { ReactNode } from 'react';
import { Pressable as RNPressable, type PressableProps, type StyleProp, type ViewStyle } from 'react-native';
import Animated, { Easing, useAnimatedStyle, useSharedValue, withTiming } from 'react-native-reanimated';

import { useTheme } from '../theme';
import { curve, duration } from '../tokens';

const PRESSED_OPACITY = 0.6;
const ease = Easing.bezier(...curve);

type Props = Omit<PressableProps, 'style' | 'children'> & {
  style?: StyleProp<ViewStyle>;
  children: ReactNode;
};

export function Pressable({ style, children, onPressIn, onPressOut, ...rest }: Props) {
  const { reducedMotion } = useTheme();
  const pressed = useSharedValue(0);
  const animated = useAnimatedStyle(() => ({ opacity: 1 - pressed.value * (1 - PRESSED_OPACITY) }));

  const to = (v: number) => {
    // 减少动效时也保留这个反馈：它只是 160ms 的淡入淡出，在允许范围内
    pressed.value = reducedMotion ? v : withTiming(v, { duration: duration.press, easing: ease });
  };

  return (
    <RNPressable
      {...rest}
      onPressIn={(e) => {
        to(1);
        onPressIn?.(e);
      }}
      onPressOut={(e) => {
        to(0);
        onPressOut?.(e);
      }}
    >
      <Animated.View style={[style, animated]}>{children}</Animated.View>
    </RNPressable>
  );
}
