/**
 * 列表行左右滑：左滑喜欢（已喜欢时取消喜欢），右滑移除（弹确认）。
 *
 * 只在推入页的列表里用（歌单详情、最近播放）：tab 页的左右滑留给翻页。
 * 和推入页的右滑返回怎么分：
 * - 行的手势挡住（block）推入页的手势，从行上开始的横滑归行；
 * - 屏幕左边 edge 像素不归行管（hitSlop），从那里滑还是返回；
 * - 没有“移除”的列表（在线歌单、榜单）行只认左滑，往右一动行的手势就失败，推入页接着返回。
 *
 * 行跟手平移，拖过阈值后橡皮筋并轻震一下；松手时行弹回原位，再执行动作。
 * 底下的图标只动 opacity 和 scale。图标在第一次真的横滑时才挂载：歌单页一屏十几行，
 * 每行省十来个原生 View，打开页面时挂载快不少。图标本来就跟着拖动距离淡入，晚一两帧看不出来。
 */
import * as Haptics from 'expo-haptics';
import { use, useState, type ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';
import { GestureDetector, usePanGesture } from 'react-native-gesture-handler';
import Animated, { useAnimatedStyle, useSharedValue, withTiming } from 'react-native-reanimated';
import { scheduleOnRN } from 'react-native-worklets';

import { PushGestureContext } from '@/features/shell/PushPage';
import { Icon, Text } from '@/ui/components';
import { clamp, perMs, rubber } from '@/ui/motion/physics';
import { springTo } from '@/ui/motion/spring';
import { useTheme } from '@/ui/theme';
import { duration, layout, release, space } from '@/ui/tokens';

const { distance, velocity, edge } = release.swipeRow;
/** 过了阈值时图标放大到这么多 */
const ARMED_SCALE = 1.15;

type Props = {
  loved: boolean;
  onLike: () => void;
  /** 没有时只能左滑 */
  onRemove?: () => void;
  enabled?: boolean;
  children: ReactNode;
};

const buzz = () => {
  Haptics.selectionAsync().catch(() => {});
};

export function SwipeRow({ loved, onLike, onRemove, enabled = true, children }: Props) {
  const pushPan = use(PushGestureContext);
  const { colors, reducedMotion } = useTheme();
  const x = useSharedValue(0);
  /** -1：松手就喜欢；1：松手就移除；0：都不 */
  const armed = useSharedValue(0);
  const canRemove = !!onRemove;
  const remove = onRemove ?? (() => {});
  const [swiped, setSwiped] = useState(false);
  const showActions = () => setSwiped(true);

  const pan = usePanGesture({
    enabled,
    activeOffsetX: canRemove ? [-release.slop, release.slop] : -release.slop,
    failOffsetX: canRemove ? undefined : release.slop,
    failOffsetY: [-release.slop, release.slop],
    hitSlop: { left: -edge },
    block: pushPan ?? undefined,
    onActivate: () => {
      'worklet';
      if (!swiped) scheduleOnRN(showActions);
    },
    onUpdate: (e) => {
      'worklet';
      const dx = rubber(e.translationX, -distance, canRemove ? distance : 0);
      x.set(dx);
      const a = dx <= -distance ? -1 : dx >= distance ? 1 : 0;
      if (a !== armed.value) {
        armed.set(a);
        if (a !== 0) scheduleOnRN(buzz);
      }
    },
    onDeactivate: (e) => {
      'worklet';
      const vx = perMs(e.velocityX);
      const dx = x.value;
      // 被系统或别的手势打断（canceled）时只弹回，不算数
      const like = !e.canceled && (dx <= -distance || (vx < -velocity && dx < -distance / 3));
      const drop = !e.canceled && canRemove && (dx >= distance || (vx > velocity && dx > distance / 3));
      armed.set(0);
      springTo(x, 0, e.velocityX, reducedMotion);
      if (like) scheduleOnRN(onLike);
      else if (drop) scheduleOnRN(remove);
    },
  });

  const row = useAnimatedStyle(() => ({ transform: [{ translateX: x.value }] }));
  // 跟着拖动距离淡入、长大；过了阈值再在里层放大一点。两层分开：withTiming 返回的是动画对象，不能拿来乘
  const likeStyle = useAnimatedStyle(() => {
    const p = clamp(-x.value / distance, 0, 1);
    return { opacity: p, transform: [{ scale: 0.7 + 0.3 * p }] };
  });
  const likeArmed = useAnimatedStyle(() => ({
    transform: [{ scale: withTiming(armed.value === -1 ? ARMED_SCALE : 1, { duration: duration.press }) }],
  }));
  const removeStyle = useAnimatedStyle(() => {
    const p = clamp(x.value / distance, 0, 1);
    return { opacity: p, transform: [{ scale: 0.7 + 0.3 * p }] };
  });
  const removeArmed = useAnimatedStyle(() => ({
    transform: [{ scale: withTiming(armed.value === 1 ? ARMED_SCALE : 1, { duration: duration.press }) }],
  }));

  return (
    <GestureDetector gesture={pan}>
      <View>
        {swiped ? (
          <View style={StyleSheet.absoluteFill} pointerEvents="none">
            {canRemove ? (
              <Animated.View style={[styles.act, styles.left, removeStyle]}>
                <Animated.View style={[styles.actInner, removeArmed]}>
                  <Icon name="trash" size={20} ink="inkStrong" />
                  <Text variant="uiSmall" ink="inkMuted">
                    移除
                  </Text>
                </Animated.View>
              </Animated.View>
            ) : null}
            <Animated.View style={[styles.act, styles.right, likeStyle]}>
              <Animated.View style={[styles.actInner, likeArmed]}>
                <Text variant="uiSmall" ink="inkMuted">
                  {loved ? '取消喜欢' : '喜欢'}
                </Text>
                <Icon name="heart" size={20} ink={loved ? 'inkStrong' : 'accent'} filled={!loved} />
              </Animated.View>
            </Animated.View>
          </View>
        ) : null}
        {/* 行要有底色，不然没滑开时就能看见底下的图标 */}
        <Animated.View style={[{ backgroundColor: colors.bg }, row]}>{children}</Animated.View>
      </View>
    </GestureDetector>
  );
}

const styles = StyleSheet.create({
  act: { position: 'absolute', top: 0, bottom: 0, justifyContent: 'center' },
  actInner: { flexDirection: 'row', alignItems: 'center', gap: space.s },
  left: { left: layout.pagePad },
  right: { right: layout.pagePad },
});
