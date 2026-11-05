/**
 * 正在播放：三根 ember 竖条，只动 scaleY（DESIGN.md §7.5）。暂停或取链时停住。
 */
import { useEffect } from 'react';
import { StyleSheet, View } from 'react-native';
import Animated, {
  cancelAnimation,
  Easing,
  useAnimatedStyle,
  useSharedValue,
  withDelay,
  withRepeat,
  withTiming,
} from 'react-native-reanimated';

import { useTheme } from '../theme';
import { choreography, curve } from '../tokens';

const { from, to, periods } = choreography.bars;
const ease = Easing.bezier(...curve);

export function NowPlayingBars({ active }: { active: boolean }) {
  return (
    <View style={styles.wrap}>
      {periods.map((p, i) => (
        <Bar key={i} period={p} phase={i} active={active} />
      ))}
    </View>
  );
}

function Bar({ period, phase, active }: { period: number; phase: number; active: boolean }) {
  const { colors, reducedMotion } = useTheme();
  const s = useSharedValue(0.6);

  useEffect(() => {
    if (!active || reducedMotion) {
      cancelAnimation(s);
      if (reducedMotion) s.value = 0.6;
      return;
    }
    s.value = from;
    s.value = withDelay(
      phase * 120,
      withRepeat(withTiming(to, { duration: period, easing: ease }), -1, true),
    );
    return () => cancelAnimation(s);
  }, [active, reducedMotion, period, phase, s]);

  const style = useAnimatedStyle(() => ({ transform: [{ scaleY: s.value }] }));
  return <Animated.View style={[styles.bar, { backgroundColor: colors.accent }, style]} />;
}

const styles = StyleSheet.create({
  wrap: { width: 14, height: 12, flexDirection: 'row', alignItems: 'flex-end', gap: 2 },
  // 以底边为轴缩放：RN 的 transformOrigin
  bar: { flex: 1, height: '100%', transformOrigin: 'bottom' },
});
