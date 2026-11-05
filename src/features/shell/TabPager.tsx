/**
 * S7 顶部文字 tab + 横向翻页（DESIGN.md §7.4、§7.5）。右侧是"设置"入口（音源管理在设置里）。
 * 指示条和文字亮度跟着手指走；松手按速度投射取整，最多翻一页。
 * 有推入页时禁用翻页手势。
 */
import { useState, type ReactNode } from 'react';
import { StyleSheet, useWindowDimensions, View, type LayoutChangeEvent } from 'react-native';
import { GestureDetector, usePanGesture } from 'react-native-gesture-handler';
import Animated, { interpolate, makeMutable, useAnimatedStyle, type SharedValue } from 'react-native-reanimated';
import { scheduleOnRN } from 'react-native-worklets';

import { Pressable, Text } from '@/ui/components';
import { perMs, rubber, settlePage } from '@/ui/motion/physics';
import { springTo } from '@/ui/motion/spring';
import { useTheme } from '@/ui/theme';
import { layout, release, space } from '@/ui/tokens';

import { pagerValue, useShell } from './state';

const TABS = ['我的', '发现', '搜索'] as const;
const IND_W = 14;
/** 手势开始时的页位置 */
const startPage = makeMutable(0);

type Props = {
  top: number;
  pages: [ReactNode, ReactNode, ReactNode];
  onOpenSettings: () => void;
};

export function TabPager({ top, pages, onOpenSettings }: Props) {
  const { width } = useWindowDimensions();
  const { colors, reducedMotion } = useTheme();
  const setTab = useShell((s) => s.setTab);
  const pushed = useShell((s) => s.stack.some((e) => !e.closing));
  const [centers, setCenters] = useState<number[]>([0, 0, 0]);

  const go = (i: number, v = 0) => {
    setTab(i);
    springTo(pagerValue, i, v, reducedMotion);
  };

  const pan = usePanGesture({
    enabled: !pushed,
    activeOffsetX: [-release.slop, release.slop],
    failOffsetY: [-release.slop, release.slop],
    onUpdate: (e) => {
      'worklet';
      pagerValue.value = rubber(startPage.value - e.translationX / width, 0, TABS.length - 1);
    },
    onBegin: () => {
      'worklet';
      startPage.value = pagerValue.value;
    },
    onDeactivate: (e) => {
      'worklet';
      const v = (-perMs(e.velocityX) * 1000) / width; // 页/秒
      const target = settlePage(pagerValue.value, v, Math.round(startPage.value), TABS.length);
      springTo(pagerValue, target, v, reducedMotion);
      scheduleOnRN(setTab, target);
    },
  });

  const track = useAnimatedStyle(() => ({ transform: [{ translateX: -pagerValue.value * width }] }));

  return (
    <View style={styles.fill}>
      <View style={[styles.head, { paddingTop: top, height: top + layout.headerHeight, backgroundColor: colors.bg }]}>
        <View style={styles.tabs}>
          {TABS.map((t, i) => (
            <TabLabel
              key={t}
              label={t}
              index={i}
              onPress={() => go(i)}
              onLayout={(e: LayoutChangeEvent) => {
                const { x, width: w } = e.nativeEvent.layout;
                setCenters((c) => {
                  const next = c.slice();
                  next[i] = x + w / 2 - IND_W / 2;
                  return next;
                });
              }}
            />
          ))}
          <Indicator centers={centers} value={pagerValue} />
        </View>
        <Pressable onPress={onOpenSettings} style={styles.src} hitSlop={space.s} accessibilityLabel="设置">
          <Text variant="ui" ink="inkMuted" style={styles.srcText}>
            设置
          </Text>
        </Pressable>
      </View>
      <GestureDetector gesture={pan}>
        <View style={styles.pager}>
          <Animated.View style={[styles.track, { width: width * TABS.length }, track]}>
            {pages.map((p, i) => (
              <View key={i} style={{ width }}>
                {p}
              </View>
            ))}
          </Animated.View>
        </View>
      </GestureDetector>
    </View>
  );
}


function TabLabel({
  label,
  index,
  onPress,
  onLayout,
}: {
  label: string;
  index: number;
  onPress: () => void;
  onLayout: (e: LayoutChangeEvent) => void;
}) {
  const on = useAnimatedStyle(() => ({
    opacity: interpolate(Math.abs(pagerValue.value - index), [0, 1], [1, 0], 'clamp'),
  }));
  return (
    <Pressable onPress={onPress} onLayout={onLayout} style={styles.tab} accessibilityRole="tab" accessibilityLabel={label}>
      <Text variant="tab" ink="inkFaint">
        {label}
      </Text>
      <Animated.View style={[StyleSheet.absoluteFill, styles.tabOn, on]} pointerEvents="none">
        <Text variant="tab" ink="inkStrong">
          {label}
        </Text>
      </Animated.View>
    </Pressable>
  );
}

function Indicator({ centers, value }: { centers: number[]; value: SharedValue<number> }) {
  const { colors } = useTheme();
  const style = useAnimatedStyle(() => {
    const i = Math.max(0, Math.min(centers.length - 2, Math.floor(value.value)));
    const k = Math.max(0, Math.min(1, value.value - i));
    const a = centers[i] ?? 0;
    const b = centers[i + 1] ?? a;
    return { transform: [{ translateX: a + (b - a) * k }] };
  });
  return <Animated.View style={[styles.ind, { backgroundColor: colors.accent }, style]} />;
}

export function useGoToTab() {
  const { reducedMotion } = useTheme();
  const setTab = useShell((s) => s.setTab);
  return (i: number) => {
    setTab(i);
    springTo(pagerValue, i, 0, reducedMotion);
  };
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  head: {
    zIndex: 3,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: layout.pagePad,
  },
  tabs: { flexDirection: 'row', gap: layout.tabGap, height: layout.headerHeight, alignItems: 'center' },
  tab: { paddingVertical: space.s },
  tabOn: { paddingVertical: space.s },
  ind: { position: 'absolute', left: 0, bottom: 9, width: IND_W, height: 1.5, borderRadius: 1 },
  src: { paddingVertical: 10, paddingLeft: space.m },
  srcText: { letterSpacing: 1 },
  pager: { flex: 1, overflow: 'hidden' },
  track: { flex: 1, flexDirection: 'row' },
});
