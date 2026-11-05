/**
 * S5 歌词（逐字高亮）。
 *
 * 进度来自 shared value，当前行和逐字高亮都在 UI 线程算，不触发 React 重渲染（TECH.md §5）。
 * 现在用示例的占位歌词；接入 SDK 后换成解析后的 lyric/tlyric/lxlyric。
 */
import { useMemo } from 'react';
import { StyleSheet, View } from 'react-native';
import Animated, {
  Easing,
  useAnimatedReaction,
  useAnimatedStyle,
  useDerivedValue,
  useSharedValue,
  withSpring,
  withTiming,
  type SharedValue,
} from 'react-native-reanimated';

import { positionMs, seekTo } from '@/store/progress';
import { sample } from '@/store/sample';
import { Pressable, Text } from '@/ui/components';
import { useTheme } from '@/ui/theme';
import { curve, duration, layout, spring } from '@/ui/tokens';

type Line = { time: number; duration: number; text: string; translation?: string };

/** 每行高度固定，方便在 UI 线程直接算滚动位置 */
const LINE_H = 68;
const ease = Easing.bezier(...curve);

export function Lyrics({ visible, height }: { visible: SharedValue<number>; height: number }) {
  const lines: Line[] = sample.lyric.lines;
  const { reducedMotion } = useTheme();
  const period = useMemo(() => {
    const last = lines[lines.length - 1];
    return last ? last.time + last.duration + 1500 : 1;
  }, [lines]);

  /** 示例歌词比歌短，循环使用 */
  const t = useDerivedValue(() => positionMs.value % period);
  const index = useDerivedValue(() => {
    let i = 0;
    for (let k = 0; k < lines.length; k++) if ((lines[k]?.time ?? 0) <= t.value) i = k;
    return i;
  });

  const scroll = useSharedValue(0);
  const anchor = height * 0.32;
  useAnimatedReaction(
    () => index.value,
    (i) => {
      const target = anchor - i * LINE_H - LINE_H / 2;
      scroll.set(reducedMotion ? target : withSpring(target, spring.lyric));
    },
  );

  const col = useAnimatedStyle(() => ({ transform: [{ translateY: scroll.value }] }));
  const wrap = useAnimatedStyle(() => ({ opacity: visible.value, transform: [{ translateY: (1 - visible.value) * 60 }] }));

  return (
    <Animated.View style={[styles.wrap, { height }, wrap]} pointerEvents="box-none">
      <Animated.View style={[styles.col, col]}>
        {lines.map((l, i) => (
          <LyricLine key={i} line={l} i={i} index={index} t={t} />
        ))}
      </Animated.View>
    </Animated.View>
  );
}

function LyricLine({ line, i, index, t }: { line: Line; i: number; index: SharedValue<number>; t: SharedValue<number> }) {
  const chars = useMemo(() => Array.from(line.text), [line.text]);
  const style = useAnimatedStyle(() => {
    const on = index.value === i;
    return {
      opacity: withTiming(on ? 1 : 0.32, { duration: duration.open, easing: ease }),
      transform: [{ scale: withTiming(on ? 1 : 0.86, { duration: duration.open, easing: ease }) }],
    };
  });

  return (
    <Pressable onPress={() => seekTo(line.time)} accessibilityLabel={line.text}>
      <Animated.View style={[styles.line, style]}>
        <View style={styles.chars}>
          {chars.map((c, k) => (
            <Char key={k} c={c} k={k} n={chars.length} line={line} i={i} index={index} t={t} />
          ))}
        </View>
        {line.translation ? (
          <Text variant="uiSmall" ink="inkMuted" style={styles.tr} numberOfLines={1}>
            {line.translation}
          </Text>
        ) : null}
      </Animated.View>
    </Pressable>
  );
}

/** 逐字：示例数据没有逐字时间，按行时长均分到每个字（和示例一致） */
function Char(props: { c: string; k: number; n: number; line: Line; i: number; index: SharedValue<number>; t: SharedValue<number> }) {
  const { c, k, n, line, i, index, t } = props;
  const style = useAnimatedStyle(() => {
    if (index.value !== i) return { opacity: 1 };
    const start = line.time + (line.duration * k) / n;
    return { opacity: t.value >= start ? 1 : 0.36 };
  });
  return (
    <Animated.Text style={[styles.char, style]}>
      <Text variant="lyric" ink="inkStrong">
        {c}
      </Text>
    </Animated.Text>
  );
}

const styles = StyleSheet.create({
  wrap: { overflow: 'hidden' },
  col: { position: 'absolute', left: 0, right: 0, top: 0 },
  line: {
    height: LINE_H,
    justifyContent: 'center',
    paddingLeft: layout.pagePad + 4,
    paddingRight: layout.pagePad,
    transformOrigin: 'left',
  },
  chars: { flexDirection: 'row', flexWrap: 'nowrap' },
  char: {},
  tr: { marginTop: 6 },
});
