/**
 * S5 歌词（逐字高亮）。歌词来自曲库 SDK（store/player.ts 的 lyric），换源规则见 PRD §5。
 *
 * 进度来自 shared value，当前行和逐字高亮都在 UI 线程算（TECH.md §5）。
 * 只有当前这一行拆成逐字的小块，其他行是整行文字：一首歌几十行、上千个字，
 * 每个字都挂一个跟着进度跑的动画样式会太重。换行时 React 只重渲染两行。
 */
import { useMemo, useState } from 'react';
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
import { scheduleOnRN } from 'react-native-worklets';

import { lineAt, wordProgress, type LyricLine } from '@/core/lyric/parse';
import { usePlayer } from '@/store/player';
import { positionMs } from '@/store/progress';
import { useSettings } from '@/store/settings';
import { Pressable, Text } from '@/ui/components';
import { useTheme } from '@/ui/theme';
import { curve, duration, layout, spring } from '@/ui/tokens';

/** 每行高度固定，方便在 UI 线程直接算滚动位置。太长的行会被截断，要在真机上看效果再定 */
const LINE_H = 68;
/** 最后一行没有"下一行"，逐字均分时按这个时长算 */
const LAST_LINE_MS = 5000;
const ease = Easing.bezier(...curve);

export function Lyrics({ visible, height }: { visible: SharedValue<number>; height: number }) {
  const lyric = usePlayer((s) => s.lyric);
  // 歌词收起时只是透明，还盖在封面上：不关掉触摸的话，点屏幕中间会点到看不见的歌词行，跳进度
  const wrap = useAnimatedStyle(() => ({
    opacity: visible.value,
    transform: [{ translateY: (1 - visible.value) * 60 }],
    pointerEvents: visible.value > 0.5 ? 'box-none' : 'none',
  }));

  return (
    <Animated.View style={[styles.wrap, { height }, wrap]}>
      {lyric?.status === 'ready' ? (
        <Column key={lyric.songId} lines={lyric.lines} height={height} />
      ) : (
        <View style={[styles.empty, { paddingTop: height * 0.32 }]}>
          <Text variant="body" ink="inkMuted">
            {lyric?.status === 'none' ? '暂无歌词' : '正在加载歌词…'}
          </Text>
        </View>
      )}
    </Animated.View>
  );
}

function Column({ lines, height }: { lines: LyricLine[]; height: number }) {
  const { reducedMotion } = useTheme();
  const times = useMemo(() => lines.map((l) => l.time), [lines]);
  const index = useDerivedValue(() => lineAt(times, positionMs.value));
  const [current, setCurrent] = useState(-1);

  const scroll = useSharedValue(0);
  const anchor = height * 0.32;
  useAnimatedReaction(
    () => index.value,
    (i, prev) => {
      if (i === prev) return;
      scheduleOnRN(setCurrent, i);
      const target = anchor - Math.max(0, i) * LINE_H - LINE_H / 2;
      scroll.set(reducedMotion ? target : withSpring(target, spring.lyric));
    },
  );

  const col = useAnimatedStyle(() => ({ transform: [{ translateY: scroll.value }] }));

  return (
    <Animated.View style={[styles.col, col]}>
      {lines.map((l, i) => (
        <Line key={i} line={l} nextTime={lines[i + 1]?.time ?? l.time + LAST_LINE_MS} i={i} index={index} active={i === current} />
      ))}
    </Animated.View>
  );
}

function Line({ line, nextTime, i, index, active }: { line: LyricLine; nextTime: number; i: number; index: SharedValue<number>; active: boolean }) {
  const style = useAnimatedStyle(() => {
    const on = index.value === i;
    return {
      opacity: withTiming(on ? 1 : 0.32, { duration: duration.open, easing: ease }),
      transform: [{ scale: withTiming(on ? 1 : 0.86, { duration: duration.open, easing: ease }) }],
    };
  });
  const showTranslation = useSettings((s) => s.lyricTranslation);
  const showRoman = useSettings((s) => s.lyricRoman);
  const sub = (showTranslation ? line.translation : null) ?? (showRoman ? line.roman : null);

  return (
    <Pressable onPress={() => usePlayer.getState().seek(line.time)} accessibilityLabel={line.text}>
      <Animated.View style={[styles.line, style]}>
        {active ? (
          <Words line={line} nextTime={nextTime} />
        ) : (
          <Text variant="lyric" ink="inkStrong" numberOfLines={1}>
            {line.text || ' '}
          </Text>
        )}
        {sub ? (
          <Text variant="uiSmall" ink="inkMuted" style={styles.tr} numberOfLines={1}>
            {sub}
          </Text>
        ) : null}
      </Animated.View>
    </Pressable>
  );
}

/** 当前行：有逐字数据时按字（或词）的时间高亮，没有时按行时长均分 */
function Words({ line, nextTime }: { line: LyricLine; nextTime: number }) {
  const units = useMemo(() => (line.words?.length ? line.words.map((w) => w.text) : Array.from(line.text)), [line]);
  return (
    <View style={styles.units}>
      {units.map((u, k) => (
        <Unit key={k} text={u} k={k} line={line} nextTime={nextTime} />
      ))}
    </View>
  );
}

function Unit({ text, k, line, nextTime }: { text: string; k: number; line: LyricLine; nextTime: number }) {
  const style = useAnimatedStyle(() => ({ opacity: 0.36 + 0.64 * wordProgress(line, nextTime, k, positionMs.value) }));
  return (
    <Animated.Text style={style}>
      <Text variant="lyric" ink="inkStrong">
        {text}
      </Text>
    </Animated.Text>
  );
}

const styles = StyleSheet.create({
  wrap: { overflow: 'hidden' },
  col: { position: 'absolute', left: 0, right: 0, top: 0 },
  empty: { paddingHorizontal: layout.pagePad + 4 },
  line: {
    height: LINE_H,
    justifyContent: 'center',
    paddingLeft: layout.pagePad + 4,
    paddingRight: layout.pagePad,
    transformOrigin: 'left',
  },
  units: { flexDirection: 'row', flexWrap: 'nowrap', overflow: 'hidden' },
  tr: { marginTop: 6 },
});
