/**
 * 按住朝手指倾斜的可按压卡片（2026-11-07 用户要的 3D 效果之一）。
 *
 * 按下时量一次卡片在屏幕上的位置（getBoundingClientRect，同步），算出手指在卡片里的位置，
 * 朝那边倾斜最多 maxTilt 度、缩小一点；松手弹回。代替普通 Pressable 的变淡反馈。
 * 减少动效时退回变淡反馈（160ms 以内的淡入淡出是允许的）。
 */
import { useRef, type ComponentRef, type ReactNode } from 'react';
import { Pressable as RNPressable, View, type GestureResponderEvent, type StyleProp, type ViewStyle } from 'react-native';
import Animated, { useAnimatedStyle, useSharedValue, withTiming } from 'react-native-reanimated';

import { tiltToward } from '../motion/physics';
import { springTo } from '../motion/spring';
import { useTheme } from '../theme';
import { choreography, duration } from '../tokens';

const { tilt } = choreography.depth;

type Props = {
  onPress: () => void;
  onLongPress?: () => void;
  style?: StyleProp<ViewStyle>;
  accessibilityLabel: string;
  children: ReactNode;
};

export function TiltPressable({ onPress, onLongPress, style, accessibilityLabel, children }: Props) {
  const ref = useRef<ComponentRef<typeof View>>(null);
  const { reducedMotion } = useTheme();
  const rx = useSharedValue(0);
  const ry = useSharedValue(0);
  const pressed = useSharedValue(0);

  const down = (e: GestureResponderEvent) => {
    if (reducedMotion) {
      pressed.set(withTiming(1, { duration: duration.press }));
      return;
    }
    const r = ref.current?.getBoundingClientRect();
    if (r) {
      const t = tiltToward(e.nativeEvent.pageX - r.x, e.nativeEvent.pageY - r.y, r.width, r.height, tilt.maxTilt);
      springTo(rx, t.rx, 0, false);
      springTo(ry, t.ry, 0, false);
    }
    springTo(pressed, 1, 0, false);
  };
  const up = () => {
    if (reducedMotion) {
      pressed.set(withTiming(0, { duration: duration.press }));
      return;
    }
    springTo(rx, 0, 0, false);
    springTo(ry, 0, 0, false);
    springTo(pressed, 0, 0, false);
  };

  const anim = useAnimatedStyle(() =>
    reducedMotion
      ? { opacity: 1 - 0.4 * pressed.value, transform: [] }
      : {
          opacity: 1,
          transform: [
            { perspective: tilt.perspective },
            { rotateX: `${rx.value}deg` },
            { rotateY: `${ry.value}deg` },
            { scale: 1 - tilt.press * pressed.value },
          ],
        },
  );

  return (
    <RNPressable
      ref={ref}
      onPress={onPress}
      onLongPress={onLongPress}
      delayLongPress={380}
      onPressIn={down}
      onPressOut={up}
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel}
      accessibilityHint={onLongPress ? '长按翻到背面' : undefined}
    >
      <Animated.View style={[style, anim]}>{children}</Animated.View>
    </RNPressable>
  );
}
