/**
 * 封面卡片长按翻面（2026-11-07 用户要的 3D 效果之一）：歌单墙、歌单广场、排行榜的卡片。
 *
 * 背面是这张封面模糊后的磨砂玻璃，写着名字、说明，下面是“播放”和“打开”。
 * 同一时间只翻开一张：长按另一张时前一张翻回去；点背面的空白处翻回去。
 * 绕卡片自己的中心转（rotateY），Android 上没有 z 平移的问题。转过一半时正反面瞬间换显示，
 * 那一刻卡片正好侧对屏幕，看不出来。减少动效时直接交叉淡化。
 * 背面只在翻开时挂载：本地歌单的背面要读歌，不能每张卡片都读。
 */
import { useEffect, useState, type ReactNode } from 'react';
import { StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';
import Animated, { useAnimatedStyle, useSharedValue } from 'react-native-reanimated';
import { scheduleOnRN } from 'react-native-worklets';
import { create } from 'zustand';

import type { MusicInfo } from '@/core/types/music';
import { usePlayer } from '@/store/player';
import { GlassFill, Icon, Pressable, Text, useGlassFrame, type IconName } from '@/ui/components';
import { springTo } from '@/ui/motion/spring';
import { useTheme } from '@/ui/theme';
import { choreography, hairline, radius, space, type } from '@/ui/tokens';

const { flip } = choreography.depth;

const useFlipped = create<{ id: string | null }>(() => ({ id: null }));

export const useIsFlipped = (id: string): boolean => useFlipped((s) => s.id === id);
/** 翻开这张（已经翻开就翻回去），其他的都翻回去 */
export const flipCard = (id: string) => useFlipped.setState((s) => ({ id: s.id === id ? null : id }));
export const unflipCards = () => useFlipped.setState({ id: null });

type FlipProps = {
  id: string;
  front: ReactNode;
  /** 只在翻开时调用 */
  back: () => ReactNode;
  /** 卡片的尺寸（宽高比之类），正反面都铺满它 */
  style?: StyleProp<ViewStyle>;
};

export function FlipCover({ id, front, back, style }: FlipProps) {
  const flipped = useIsFlipped(id);
  const { reducedMotion } = useTheme();
  const f = useSharedValue(0);
  // 翻回去的动画结束前背面还要留着
  const [wasFlipped, setWasFlipped] = useState(flipped);
  const [closing, setClosing] = useState(false);
  if (wasFlipped !== flipped) {
    setWasFlipped(flipped);
    setClosing(!flipped);
  }
  const showBack = flipped || closing;

  useEffect(() => {
    springTo(f, flipped ? 1 : 0, 0, reducedMotion, undefined, (done) => {
      'worklet';
      if (done && !flipped) scheduleOnRN(setClosing, false);
    });
  }, [flipped, f, reducedMotion]);

  const frontStyle = useAnimatedStyle(() =>
    reducedMotion
      ? { opacity: 1 - f.value, transform: [] }
      : { opacity: f.value < 0.5 ? 1 : 0, transform: [{ perspective: flip.perspective }, { rotateY: `${f.value * 180}deg` }] },
  );
  const backStyle = useAnimatedStyle(() =>
    reducedMotion
      ? { opacity: f.value, transform: [] }
      : { opacity: f.value >= 0.5 ? 1 : 0, transform: [{ perspective: flip.perspective }, { rotateY: `${f.value * 180 - 180}deg` }] },
  );

  return (
    <View style={style}>
      <Animated.View style={[StyleSheet.absoluteFill, frontStyle]}>{front}</Animated.View>
      {showBack ? <Animated.View style={[StyleSheet.absoluteFill, backStyle]}>{back()}</Animated.View> : null}
    </View>
  );
}

export type BackAction = { icon: IconName; label: string; onPress: () => void; disabled?: boolean };

/** 背面：模糊封面的磨砂玻璃 + 文字 + 按钮。compact 用在矮的卡片（排行榜 3:2）上，只放名字和按钮 */
export function CardBack({
  title,
  meta,
  desc,
  backdrop,
  actions,
  compact,
}: {
  title: string;
  meta?: string | null;
  desc?: string | null;
  backdrop: string | null | undefined;
  actions: BackAction[];
  compact?: boolean;
}) {
  const { colors } = useTheme();
  const frame = useGlassFrame({ radius: radius.card, shadow: 'card' });
  // 简介只放得下几行就放几行：卡片大小不一（歌单广场的方图很小），半行露在按钮上面很难看
  const [descLines, setDescLines] = useState(0);
  return (
    <View style={[StyleSheet.absoluteFill, frame]}>
      <GlassFill radius={radius.card} backdrop={backdrop ?? null} />
      <View style={[styles.body, compact && styles.bodyCompact]}>
        <View style={styles.text}>
          <Text variant={compact ? 'ui' : 'song'} ink="inkStrong" numberOfLines={1}>
            {title}
          </Text>
          {meta && !compact ? (
            <Text variant="meta" ink="inkFaint" numberOfLines={1}>
              {meta}
            </Text>
          ) : null}
          {desc && !compact ? (
            <View style={styles.desc} onLayout={(e) => setDescLines(Math.floor(e.nativeEvent.layout.height / type.uiSmall.lineHeight))}>
              {descLines > 0 ? (
                <Text variant="uiSmall" ink="inkMuted" numberOfLines={descLines}>
                  {desc}
                </Text>
              ) : null}
            </View>
          ) : null}
        </View>
        <View style={styles.actions}>
          {actions.map((a) => (
            <Pressable
              key={a.label}
              onPress={a.onPress}
              disabled={a.disabled}
              style={[styles.pill, { borderColor: colors.hairStrong }, a.disabled && styles.disabled]}
              accessibilityRole="button"
              accessibilityLabel={a.label}
            >
              <Icon name={a.icon} size={14} ink="inkStrong" />
              <Text variant="uiSmall" ink="inkStrong">
                {a.label}
              </Text>
            </Pressable>
          ))}
        </View>
      </View>
    </View>
  );
}

/** 背面的“播放”：取到歌（可能要联网）后从第一首放，翻回正面 */
export async function playFrom(load: () => MusicInfo[] | Promise<MusicInfo[]>, name: string): Promise<void> {
  const { showToast, playList } = usePlayer.getState();
  try {
    const songs = await load();
    if (!songs.length) {
      showToast('这里还没有歌');
      return;
    }
    playList(songs, 0, name);
    unflipCards();
  } catch (e) {
    showToast('没取到歌单', e instanceof Error ? e.message : String(e));
  }
}

const styles = StyleSheet.create({
  body: { flex: 1, padding: space.m, justifyContent: 'space-between', overflow: 'hidden' },
  bodyCompact: { paddingVertical: space.s },
  text: { flex: 1, gap: 3, overflow: 'hidden' },
  desc: { flex: 1, marginTop: space.xs },
  actions: { flexDirection: 'row', gap: space.s, marginTop: space.s },
  pill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.xs,
    height: 30,
    paddingHorizontal: 10,
    borderWidth: hairline,
    borderRadius: radius.pill,
  },
  disabled: { opacity: 0.4 },
});
