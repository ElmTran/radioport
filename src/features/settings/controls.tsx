/**
 * 设置页用的两个控件：开关、单选。颜色只用强调色表示"打开 / 选中"（DESIGN.md §2.1），动画只动 transform 和 opacity。
 */
import { useEffect } from 'react';
import { StyleSheet, View } from 'react-native';
import Animated, { Easing, useAnimatedStyle, useSharedValue, withTiming } from 'react-native-reanimated';

import { Pressable, Text } from '@/ui/components';
import { useTheme } from '@/ui/theme';
import { curve, duration, hairline, radius, space } from '@/ui/tokens';

const TRACK_W = space.xxxl;
const TRACK_H = space.xl;
const KNOB = space.l;
/** 圆点到轨道边缘的距离（含描边） */
const INSET = (TRACK_H - KNOB) / 2;
const TRAVEL = TRACK_W - KNOB - INSET * 2;
const ease = Easing.bezier(...curve);

/** 开关：只是显示，点击由整行处理 */
export function Toggle({ on }: { on: boolean }) {
  const { colors, reducedMotion } = useTheme();
  const v = useSharedValue(on ? 1 : 0);

  useEffect(() => {
    // 减少动效：圆点直接到位（位移），填充只保留短淡入淡出
    v.set(reducedMotion ? (on ? 1 : 0) : withTiming(on ? 1 : 0, { duration: duration.move, easing: ease }));
  }, [on, reducedMotion, v]);

  const fill = useAnimatedStyle(() => ({ opacity: v.value }));
  const knob = useAnimatedStyle(() => ({ transform: [{ translateX: v.value * TRAVEL }] }));

  return (
    <View style={[styles.track, { borderColor: colors.hairStrong }]}>
      <Animated.View style={[styles.fill, { backgroundColor: colors.accent }, fill]} />
      <Animated.View style={[styles.knob, { backgroundColor: colors.inkStrong }, knob]} />
    </View>
  );
}

export type Choice<T> = { value: T; label: string };

/** 单选：一排胶囊，选中的用强调色。mono 为 true 时用等宽读数字体（音质、容量） */
export function Choices<T extends string | number>({
  options,
  value,
  onChange,
  mono,
}: {
  options: readonly Choice<T>[];
  value: T;
  onChange: (v: T) => void;
  mono?: boolean;
}) {
  const { colors } = useTheme();
  return (
    <View style={styles.choices} accessibilityRole="radiogroup">
      {options.map((o) => {
        const on = o.value === value;
        return (
          <Pressable
            key={String(o.value)}
            onPress={() => onChange(o.value)}
            accessibilityRole="radio"
            accessibilityState={{ selected: on }}
            accessibilityLabel={o.label}
            style={[styles.chip, { borderColor: on ? colors.accent : colors.hairStrong }]}
          >
            <Text variant={mono ? 'meta' : 'ui'} ink={on ? 'accent' : 'inkMuted'}>
              {o.label}
            </Text>
          </Pressable>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  track: { width: TRACK_W, height: TRACK_H, borderRadius: radius.pill, borderWidth: hairline },
  fill: {
    position: 'absolute',
    top: -hairline,
    left: -hairline,
    right: -hairline,
    bottom: -hairline,
    borderRadius: radius.pill,
  },
  knob: {
    position: 'absolute',
    top: INSET - hairline,
    left: INSET - hairline,
    width: KNOB,
    height: KNOB,
    borderRadius: radius.pill,
  },
  choices: { flexDirection: 'row', flexWrap: 'wrap', gap: space.s, marginTop: space.m },
  chip: {
    height: space.xxl,
    paddingHorizontal: space.m,
    borderRadius: radius.pill,
    borderWidth: hairline,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
