/**
 * I9 提示条：顶部胶囊，从上方滑入，2.4 秒后收回；可以上滑提前关掉。
 */
import { useEffect } from 'react';
import { StyleSheet, View } from 'react-native';
import { GestureDetector, usePanGesture } from 'react-native-gesture-handler';
import Animated, { useAnimatedStyle, useSharedValue } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { usePlayer } from '@/store/player';
import { GlassFill, Text, useGlassFrame } from '@/ui/components';
import { springTo } from '@/ui/motion/spring';
import { useTheme } from '@/ui/theme';
import { radius, space } from '@/ui/tokens';

const SHOW_MS = 2400;

export function Toast() {
  const toast = usePlayer((s) => s.toast);
  const insets = useSafeAreaInsets();
  const { colors, reducedMotion } = useTheme();
  const frame = useGlassFrame({ radius: radius.pill });
  const v = useSharedValue(0);

  useEffect(() => {
    if (!toast) return;
    springTo(v, 1, 0, reducedMotion);
    const id = setTimeout(() => springTo(v, 0, 0, reducedMotion), SHOW_MS);
    return () => clearTimeout(id);
  }, [toast, v, reducedMotion]);

  const pan = usePanGesture({
    onDeactivate: (e) => {
      'worklet';
      if (e.translationY < -10) springTo(v, 0, 0, reducedMotion);
    },
  });

  const style = useAnimatedStyle(() => ({ opacity: v.value, transform: [{ translateY: (1 - v.value) * -90 }] }));

  if (!toast) return null;
  return (
    <View pointerEvents="box-none" style={[styles.wrap, { top: insets.top + space.s }]}>
      <GestureDetector gesture={pan}>
        <Animated.View style={[styles.toast, frame, style]}>
          <GlassFill radius={radius.pill} />
          <View style={[styles.dot, { backgroundColor: colors.accent }]} />
          <Text variant="ui" ink="inkStrong" numberOfLines={1}>
            {toast.text}
          </Text>
          {toast.sub ? (
            <Text variant="meta" ink="inkFaint" numberOfLines={1} style={styles.sub}>
              {toast.sub}
            </Text>
          ) : null}
        </Animated.View>
      </GestureDetector>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { position: 'absolute', left: 0, right: 0, alignItems: 'center' },
  toast: {
    maxWidth: 340,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingVertical: 10,
    paddingLeft: 14,
    paddingRight: space.l,
  },
  dot: { width: 6, height: 6, borderRadius: radius.pill },
  sub: { flexShrink: 1, letterSpacing: 1 },
});
