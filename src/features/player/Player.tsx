/**
 * S4 播放页 + S7 mini 播放条，一个组件、一组 shared value。
 *
 * 状态全部从三个数推出来：
 * - playerOpen：0 = mini 条，1 = 全屏
 * - lyricsOpen：0 = 封面，1 = 歌词
 * - swipeX：左右切歌的位移（px）
 *
 * I3 展开：mini 的缩略图就是共享元素，连续长成整屏封面；文字在进度 55% 之后才淡入。
 * I4 切歌：交叉淡化。当前封面原地按拖动比例淡出，
 * 要切到的那首垫在下面，从微微放大落回原大；文字块 0.3 倍跟随并淡出。
 * 按钮切歌（上一首、下一首、队列里点）也一样淡过去。
 *
 * 沉浸式：在封面上轻点一下，文字、按钮和状态栏都淡出，只剩铺满的封面在慢慢动；
 * 再点一下回来。沉浸时照样能左右切歌、下拉收起；上拉歌词先退出沉浸。
 *
 * 封面按歌分层（Face，key 是歌曲 id），不是按位置分槽：切歌时只是各层换个角色，
 * 已经加载好的图片不会重新加载。以前是同一个槽换图片地址，expo-image 换地址时先清空再淡入，
 * 每次切歌都会闪一下。各层的角色放在 shared value 里（faces）。滑动切歌结束时位移停在一整屏，
 * 画面已经是下一首；React 换歌后，角色和位移归零在 UI 线程的同一帧里改，画面一帧都不变。
 * 按住封面：图层朝手指那边倾斜几度，松手或开始拖动时回正。
 * 上拉歌词：封面淡出并放大 6%，背景换成模糊封面。
 */
import { useEffect, useState, type ComponentRef, type RefObject } from 'react';
import { BackHandler, StyleSheet, TextInput, useWindowDimensions, View } from 'react-native';
import { GestureDetector, usePanGesture } from 'react-native-gesture-handler';
import Animated, {
  cancelAnimation,
  Easing,
  interpolate,
  useAnimatedProps,
  useAnimatedStyle,
  useDerivedValue,
  useSharedValue,
  withRepeat,
  withTiming,
  type SharedValue,
} from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { scheduleOnRN, scheduleOnUI } from 'react-native-worklets';
import { setStatusBarHidden } from 'expo-status-bar';
import { BlurView } from 'expo-blur';
import { Image } from 'expo-image';

import { expandPlayer, lyricsOpen, miniThumbRect, playerOpen, useShell } from '@/features/shell/state';
import { isOnline, type MusicInfo } from '@/core/types/music';
import { toggleLove, useIsLoved } from '@/store/library';
import { QUALITY_LABEL, SOURCE_NAME, usePlayer, useCurrentSong, useNeighbor, type LoadPhase } from '@/store/player';
import { durationMs, formatTime, positionMs, progressOf } from '@/store/progress';
import { albumOf, getSong, useCoverUrl } from '@/store/songs';
import { Cover, Icon, NowPlayingBars, PhotoFade, Pressable, Spinner, Text } from '@/ui/components';
import { clamp, lateFade, perMs, playerDragKind, progressVelocity, settleOpen, settleSwipe, tiltToward } from '@/ui/motion/physics';
import { springTo } from '@/ui/motion/spring';
import { useTheme } from '@/ui/theme';
import { choreography, curve, duration, fontFamily, hairline, layout, photo, radius, release, space, type } from '@/ui/tokens';

import { Lyrics } from './Lyrics';

const { expand, swipe, lyrics: lyr, kenBurns, disc, depth } = choreography;
const { mini: MINI, player: P } = layout;

export function Player({ blurTarget }: { blurTarget: RefObject<ComponentRef<typeof View> | null> }) {
  const song = useCurrentSong();
  const { width: W, height: H } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const { colors, scheme, reducedMotion } = useTheme();
  const setExpanded = useShell((s) => s.setPlayerExpanded);
  const expanded = useShell((s) => s.playerExpanded);
  const openSheet = useShell((s) => s.openSheet);
  const skip = usePlayer((s) => s.skip);

  const swipeX = useSharedValue(0);
  const miniShow = useSharedValue(0);
  const miniX = useSharedValue(0);
  const drag = useSharedValue<'none' | 'open' | 'close' | 'lyr' | 'swipe'>('none');
  const start = useSharedValue(0);
  // 手指按下的位置，用来判方向。不能用 translation：它在手势激活时清零，激活后第一个事件总是 (0, 0)
  const downX = useSharedValue(0);
  const downY = useSharedValue(0);
  // 按住封面时的倾斜角（度）
  const tiltX = useSharedValue(0);
  const tiltY = useSharedValue(0);
  // 沉浸式：1 = 只剩封面。immersive 是给状态栏和无障碍用的离散状态
  const calm = useSharedValue(0);
  const [immersive, setImmersive] = useState(false);

  // 相邻两首（和真正会切到的一致，随机模式下是预先抽好的那首）。没有时滑动切歌弹回原位
  const prevSong = useNeighbor(-1);
  const nextSong = useNeighbor(1);
  const canPrev = useSharedValue(false);
  const canNext = useSharedValue(false);

  // ---------------------------------------------------------------- 封面分层
  // 切歌时上一首当前歌要淡出（按钮切歌），记在 leaving 里，淡完再去掉。滑动切歌时它已经淡没了，不用再淡
  const [shown, setShown] = useState<{ id: string | null; leaving: MusicInfo | null; swipedTo: string | null }>({
    id: song?.id ?? null,
    leaving: null,
    swipedTo: null,
  });
  if (song && song.id !== shown.id) {
    const before = shown.id ? getSong(shown.id) : undefined;
    setShown({ id: song.id, leaving: shown.swipedTo === song.id || !before ? null : before, swipedTo: null });
  }
  const leaving = shown.leaving && shown.leaving.id !== song?.id ? shown.leaving : null;
  // 各层的先后按第一次出现排，之后不变：React 调整 keyed 子元素的顺序会把原生 View 拆下来再插回去，
  // 图片可能重新加载。谁盖在谁上面用 zIndex（Face 里按角色给）
  const present = uniqueSongs([prevSong, song, nextSong, leaving]);
  const [order, setOrder] = useState<string[]>([]);
  const kept = order.filter((id) => present.some((s) => s.id === id));
  const added = present.filter((s) => !order.includes(s.id)).map((s) => s.id);
  if (added.length || kept.length !== order.length) setOrder([...kept, ...added]);
  const faces = useSharedValue<FaceState>(faceState(prevSong, song, nextSong, null));
  const fade = useSharedValue(1);
  const ids = useSharedValue({ prev: prevSong?.id ?? null, next: nextSong?.id ?? null, cur: song?.id ?? null });

  useEffect(() => {
    const state = faceState(prevSong, song, nextSong, leaving);
    const next = { prev: prevSong?.id ?? null, next: nextSong?.id ?? null, cur: song?.id ?? null };
    const hasPrev = !!prevSong;
    const hasNext = !!nextSong;
    const startFade = !!leaving;
    const fadeMs = reducedMotion ? choreography.swipe.fadeReduced : choreography.swipe.fade;
    // 一次在 UI 线程改完：角色、淡出、滑动位移归零要在同一帧生效，不然会先闪回上一首
    scheduleOnUI(() => {
      'worklet';
      const songChanged = ids.value.cur !== next.cur;
      canPrev.set(hasPrev);
      canNext.set(hasNext);
      ids.set(next);
      if (startFade) {
        fade.set(0);
        fade.set(withTiming(1, { duration: fadeMs }));
      }
      faces.set(state);
      if (songChanged) swipeX.set(0);
    });
  }, [prevSong, song, nextSong, leaving, reducedMotion, faces, fade, ids, canPrev, canNext, swipeX]);

  // 收起播放页（包括返回键收起）时一并退出沉浸
  const [wasExpanded, setWasExpanded] = useState(expanded);
  if (wasExpanded !== expanded) {
    setWasExpanded(expanded);
    if (!expanded) setImmersive(false);
  }
  // 沉浸时藏起状态栏
  useEffect(() => {
    setStatusBarHidden(immersive, 'fade');
    if (!immersive) calm.set(withTiming(0, { duration: duration.move }));
  }, [immersive, calm]);
  // 沉浸时返回键先退出沉浸。只在沉浸时注册：后注册的先收到，排在 AppShell 收起播放页的前面
  useEffect(() => {
    if (!immersive) return;
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      setImmersive(false);
      return true;
    });
    return () => sub.remove();
  }, [immersive]);

  // 淡完就不再画上一首
  useEffect(() => {
    if (!leaving) return;
    const t = setTimeout(
      () => setShown((s) => (s.leaving?.id === leaving.id ? { ...s, leaving: null } : s)),
      (reducedMotion ? choreography.swipe.fadeReduced : choreography.swipe.fade) + 80,
    );
    return () => clearTimeout(t);
  }, [leaving, reducedMotion]);

  // 滑动切歌到头：UI 线程这边画面已经是下一首了，记一下，React 换歌时不再淡一遍
  const swipeTo = (dir: 1 | -1) => {
    const s = usePlayer.getState();
    const i = dir === 1 ? s.upNext : s.upPrev;
    const target = i === null ? null : (s.queue[i] ?? null);
    setShown((v) => ({ ...v, swipedTo: target }));
    skip(dir, { restart: false });
  };

  // mini 条出现（I2）
  useEffect(() => {
    springTo(miniShow, song ? 1 : 0, 0, reducedMotion);
  }, [song, miniShow, reducedMotion]);

  // 切歌后 mini 条的位移归零（播放页的位移在上面和封面角色一起归零）
  const songId = song?.id;
  useEffect(() => {
    miniX.set(0);
  }, [songId, miniX]);

  const open = (v = 0) => {
    'worklet';
    springTo(playerOpen, 1, v, reducedMotion);
    scheduleOnRN(setExpanded, true);
  };
  const close = (v = 0) => {
    'worklet';
    springTo(lyricsOpen, 0, 0, reducedMotion);
    springTo(playerOpen, 0, v, reducedMotion);
    // 沉浸式由 expanded 变 false 时自动退出（见上面），这里不用管
    scheduleOnRN(setExpanded, false);
  };
  // 进出沉浸式：文字按钮淡入淡出，只动 opacity
  const setCalm = (on: boolean) => {
    'worklet';
    calm.set(withTiming(on ? 1 : 0, { duration: reducedMotion ? duration.press : duration.move, easing: Easing.bezier(...curve) }));
    scheduleOnRN(setImmersive, on);
  };

  // 两个手势都要按状态开关，只靠子视图的 pointerEvents 拦不住：RNGH 在子视图不接触摸时
  // 仍然会记录检测层自己的手势。全屏的 playerPan 一激活就取消下层的滚动，整个 App 都滑不动
  // ---------------------------------------------------------------- 手势：mini 条
  const miniTravel = release.openPlayer.travel;
  const miniPan = usePanGesture({
    enabled: !expanded,
    minDistance: release.slop,
    onBegin: (e) => {
      'worklet';
      drag.set('none');
      downX.set(e.x);
      downY.set(e.y);
    },
    onUpdate: (e) => {
      'worklet';
      if (drag.value === 'none') {
        const dy = e.y - downY.value;
        const horizontal = Math.abs(e.x - downX.value) > Math.abs(dy);
        if (!horizontal && dy < 0) {
          drag.set('open');
          cancelAnimation(playerOpen);
        } else if (horizontal) {
          drag.set('swipe');
        } else return;
      }
      if (drag.value === 'open') playerOpen.set(clamp(-e.translationY / miniTravel, 0, 1));
      else if (drag.value === 'swipe') miniX.set(e.translationX * release.miniSwipe.follow);
    },
    onDeactivate: (e) => {
      'worklet';
      const vx = perMs(e.velocityX);
      const vy = perMs(e.velocityY);
      if (drag.value === 'open') {
        const toOpen = settleOpen(-vy, playerOpen.value, release.openPlayer.velocity, release.openPlayer.position);
        const v = progressVelocity(vy, miniTravel, -1);
        if (toOpen) open(v);
        else close(v);
      } else if (drag.value === 'swipe') {
        const settled = settleSwipe(e.translationX, vx, release.miniSwipe);
        const dir = (settled === 1 && !canNext.value) || (settled === -1 && !canPrev.value) ? 0 : settled;
        if (dir === 0) springTo(miniX, 0, e.velocityX, reducedMotion);
        else
          springTo(miniX, -dir * release.miniSwipe.exit, e.velocityX, reducedMotion, undefined, (done) => {
            'worklet';
            if (done) scheduleOnRN(swipeTo, dir);
          });
      }
      drag.set('none');
    },
  });
  // 点按用 Pressable，不用 Tap 手势：Tap 和条上的按钮会同时触发，点暂停时播放页也会打开
  const expandFromTap = () => expandPlayer(reducedMotion);

  // ---------------------------------------------------------------- 手势：播放页
  // 必须写在手势前面：worklet 创建时就捕获外部变量，写在后面捕获到的是 undefined
  const lyrTravel = release.lyrics.travel;
  // 封面能按出倾斜的范围：顶栏以下、歌名区以上（下面是按钮，按它们时封面不该动）
  const tiltTop = insets.top + layout.headerHeight;
  const tiltBottom = H - P.infoBottom - insets.bottom;
  const releaseTilt = () => {
    'worklet';
    springTo(tiltX, 0, 0, reducedMotion);
    springTo(tiltY, 0, 0, reducedMotion);
  };
  const playerPan = usePanGesture({
    enabled: expanded,
    minDistance: release.slop,
    onBegin: (e) => {
      'worklet';
      drag.set('none');
      downX.set(e.x);
      downY.set(e.y);
      if (!reducedMotion && playerOpen.value > 0.98 && lyricsOpen.value < 0.5 && e.y > tiltTop && e.y < tiltBottom) {
        const t = tiltToward(e.x, e.y, W, H, depth.coverTilt.maxTilt);
        springTo(tiltX, t.rx, 0, false);
        springTo(tiltY, t.ry, 0, false);
      }
    },
    onUpdate: (e) => {
      'worklet';
      if (playerOpen.value < 0.98 && drag.value === 'none') return;
      if (drag.value === 'none') {
        const kind = playerDragKind(e.x - downX.value, e.y - downY.value, lyricsOpen.value > 0.5);
        if (!kind) return;
        releaseTilt();
        drag.set(kind);
        if (kind === 'lyr') {
          if (calm.value > 0) setCalm(false);
          start.set(lyricsOpen.value);
        } else if (kind === 'swipe') {
          cancelAnimation(swipeX);
          start.set(swipeX.value);
        }
      }
      if (drag.value === 'lyr') lyricsOpen.set(clamp(start.value - e.translationY / lyrTravel, 0, 1));
      else if (drag.value === 'swipe') swipeX.set(start.value + e.translationX);
      else if (drag.value === 'close') playerOpen.set(clamp(1 - e.translationY / release.closePlayer.travel, 0, 1));
    },
    onDeactivate: (e) => {
      'worklet';
      const vx = perMs(e.velocityX);
      const vy = perMs(e.velocityY);
      if (drag.value === 'lyr') {
        const toLyrics = settleOpen(-vy, lyricsOpen.value, release.lyrics.velocity, release.lyrics.position);
        springTo(lyricsOpen, toLyrics ? 1 : 0, progressVelocity(vy, lyrTravel, -1), reducedMotion);
      } else if (drag.value === 'swipe') {
        const settled = settleSwipe(swipeX.value, vx);
        const dir = (settled === 1 && !canNext.value) || (settled === -1 && !canPrev.value) ? 0 : settled;
        if (dir === 0) springTo(swipeX, 0, e.velocityX, reducedMotion);
        else
          springTo(swipeX, -dir * W, e.velocityX, reducedMotion, undefined, (done) => {
            'worklet';
            // 位移停在一整屏（画面已经是下一首），等 React 换歌后再和角色一起归零
            if (done) scheduleOnRN(swipeTo, dir);
          });
      } else if (drag.value === 'close') {
        const stay = settleOpen(-vy, playerOpen.value, release.closePlayer.velocity, release.closePlayer.position);
        const v = progressVelocity(vy, release.closePlayer.travel, -1);
        if (stay) open(v);
        else close(v);
      }
      drag.set('none');
    },
    onFinalize: (e) => {
      'worklet';
      releaseTilt();
      // 没拖动就松手是轻点：在封面上（不是按钮、歌词）就进出沉浸式。按钮自己接住了点击，
      // 这个手势在按钮上也会走到这里，所以按位置排除：沉浸时整屏都是封面，哪里点都退出。
      // 没拖起来的 pan 松手时是 FAILED，canceled 为 true，所以不能用 canceled 判断
      const tap = drag.value === 'none' && Math.abs(e.x - downX.value) < release.slop && Math.abs(e.y - downY.value) < release.slop;
      if (tap && playerOpen.value > 0.98 && lyricsOpen.value < 0.5) {
        if (calm.value > 0.5) setCalm(false);
        else if (downY.value > tiltTop && downY.value < tiltBottom) setCalm(true);
      }
    },
  });

  // ---------------------------------------------------------------- 播放页其余层
  const playerLayer = useAnimatedStyle(() => ({
    pointerEvents: playerOpen.value > 0.9 ? 'auto' : 'none',
  }));
  const dim = useAnimatedStyle(() => ({ opacity: Math.min(1, playerOpen.value * 1.3) * photo.playerDim }));
  const blur = useAnimatedStyle(() => ({ opacity: lyricsOpen.value * playerOpen.value }));
  // 沉浸时上下两道压暗也去掉，封面完整露出来
  const shade = useAnimatedStyle(() => ({ opacity: clamp((playerOpen.value - 0.3) / 0.7, 0, 1) * (1 - calm.value) }));
  const ui = useDerivedValue(() => lateFade(playerOpen.value, expand.uiStart) * (1 - calm.value));
  const swipeFade = useDerivedValue(() => 1 - Math.min(1, (Math.abs(swipeX.value) / W) * 1.8));

  // ui 在沉浸时是 0：按钮这时看不见，也不能点（点哪里都是退出沉浸）
  const head = useAnimatedStyle(() => ({
    opacity: ui.value,
    transform: [{ translateY: (1 - ui.value) * -12 }],
    pointerEvents: calm.value > 0.01 ? 'none' : 'auto',
  }));
  const kicker = useAnimatedStyle(() => ({ opacity: 1 - lyricsOpen.value }));
  const compact = useAnimatedStyle(() => ({
    opacity: lyricsOpen.value * ui.value,
    transform: [{ translateY: (1 - lyricsOpen.value) * 10 }],
  }));
  const info = useAnimatedStyle(() => ({
    opacity: ui.value * (1 - lyricsOpen.value) * swipeFade.value,
    transform: [
      { translateX: swipeX.value * swipe.textFollow },
      { translateY: (1 - ui.value) * 24 - lyricsOpen.value * 30 },
    ],
  }));
  const lift = useAnimatedStyle(() => ({
    opacity: ui.value,
    transform: [{ translateY: (1 - ui.value) * 30 }],
    pointerEvents: calm.value > 0.01 ? 'none' : 'auto',
  }));
  const hint = useAnimatedStyle(() => ({ opacity: ui.value * (1 - lyricsOpen.value) * swipeFade.value }));
  const lyricsVisible = useDerivedValue(() => lyricsOpen.value * ui.value);

  // mini 条
  const miniStyle = useAnimatedStyle(() => {
    const m = miniShow.value;
    const p = playerOpen.value;
    return {
      opacity: m * (1 - clamp(p / 0.3, 0, 1)),
      transform: [{ translateY: (1 - m) * 110 - p * 50 }],
      pointerEvents: m > 0.5 && p < 0.5 ? 'auto' : 'none',
    };
  });
  const miniText = useAnimatedStyle(() => ({
    opacity: 1 - Math.min(1, Math.abs(miniX.value) / 140),
    transform: [{ translateX: miniX.value }],
  }));
  const miniThumbVisible = useAnimatedStyle(() => ({ opacity: 1 - clamp(playerOpen.value / expand.thumbFade, 0, 1) }));

  const cover = useCoverUrl(song);

  if (!song) return null;

  const miniBottom = MINI.bottom + insets.bottom;

  return (
    <>
      {/* 下层压暗 */}
      <Animated.View pointerEvents="none" style={[StyleSheet.absoluteFill, styles.dim, dim]} />

      {/* 播放页 */}
      <GestureDetector gesture={playerPan}>
        <Animated.View style={[StyleSheet.absoluteFill, playerLayer]}>
          <BlurBackdrop song={song} style={blur} />
          {/* 封面各层包在一个容器里，zIndex 只在容器内排：从下到上是相邻两首、当前这首、正在淡出的上一首 */}
          <View pointerEvents="none" style={StyleSheet.absoluteFill}>
            {order.map((id) => {
              const s = present.find((p) => p.id === id);
              if (!s) return null;
              const layer = s.id === leaving?.id ? 3 : s.id === song.id ? 2 : 1;
              return (
                <Face key={id} song={s} layer={layer} current={s.id === song.id} faces={faces} fade={fade} swipeX={swipeX} tiltX={tiltX} tiltY={tiltY} W={W} H={H} />
              );
            })}
          </View>
          <Animated.View pointerEvents="none" style={[StyleSheet.absoluteFill, shade]}>
            <PhotoFade edge="top" />
            <PhotoFade edge="bottom" />
          </Animated.View>

          {/* 顶部 */}
          <Animated.View style={[styles.head, { top: insets.top }, head]}>
            {/* 左右两边一样宽，中间的"正在播放"才居中 */}
            <View style={styles.side}>
              <Pressable onPress={() => close(0)} style={styles.icon} accessibilityLabel="收起">
                <Icon name="down" />
              </Pressable>
            </View>
            <Animated.View style={[styles.kicker, kicker]}>
              <Text variant="kicker" ink="inkMuted" numberOfLines={1}>
                正在播放 · {usePlayer.getState().queueName}
              </Text>
            </Animated.View>
            <View style={[styles.side, styles.sideEnd]}>
              <LoveButton song={song} />
              <Pressable onPress={() => openSheet({ kind: 'song', songId: song.id })} style={styles.icon} accessibilityLabel="更多操作">
                <Icon name="more" />
              </Pressable>
            </View>
          </Animated.View>
          <Animated.View style={[styles.compact, { top: insets.top + 6 }, compact]} pointerEvents="none">
            <Cover uri={cover} seed={song.name} style={styles.compactCover} rounded />
            <View style={styles.flex}>
              <Text variant="miniSong" ink="inkStrong" numberOfLines={1}>
                {song.name}
              </Text>
              <Text variant="uiSmall" ink="inkMuted" numberOfLines={1}>
                {song.singer}
              </Text>
            </View>
          </Animated.View>

          {/* 歌词 */}
          <View style={[styles.lyrics, { top: insets.top + 64, bottom: P.infoBottom - 4 + insets.bottom }]} pointerEvents="box-none">
            <Lyrics visible={lyricsVisible} height={H - insets.top - 64 - (P.infoBottom - 4 + insets.bottom)} />
          </View>

          {/* 歌名区 */}
          <Animated.View style={[styles.info, { bottom: P.infoBottom + insets.bottom }, info]} pointerEvents="none">
            <SongInfo song={song} />
          </Animated.View>

          {/* 进度 */}
          <Animated.View style={[styles.seek, { bottom: P.seekBottom + insets.bottom }, lift]}>
            <SeekBar width={W - layout.pagePad * 2} />
          </Animated.View>

          {/* 控制 */}
          <Animated.View style={[styles.controls, { bottom: P.controlsBottom + insets.bottom }, lift]}>
            <ModeButton />
            <Pressable onPress={() => skip(-1)} style={styles.skip} accessibilityLabel="上一首">
              <Icon name="prev" size={26} />
            </Pressable>
            <PlayButton size={P.playButton} />
            <Pressable onPress={() => skip(1)} style={styles.skip} accessibilityLabel="下一首">
              <Icon name="next" size={26} />
            </Pressable>
            <Pressable onPress={() => openSheet({ kind: 'queue' })} style={styles.icon} accessibilityLabel="播放队列">
              <Icon name="queue" size={20} ink="inkMuted" />
            </Pressable>
          </Animated.View>

          <Animated.View style={[styles.hint, { bottom: 26 + insets.bottom }, hint]} pointerEvents="none">
            <Icon name="up" size={13} ink="inkFaint" />
            <Text variant="kicker" ink="inkFaint">
              上滑看歌词
            </Text>
          </Animated.View>
        </Animated.View>
      </GestureDetector>

      {/* mini 播放条 */}
      <GestureDetector gesture={miniPan}>
        <Animated.View
          style={[
            styles.mini,
            { bottom: miniBottom, borderColor: colors.hairStrong, boxShadow: colors.shadowFloat },
            miniStyle,
          ]}
        >
          {/* Android 12 以下退回半透明。floating 叠在模糊上面，底色仍然只听 token */}
          <BlurView
            blurTarget={blurTarget}
            blurMethod="dimezisBlurViewSdk31Plus"
            // 播放页盖住 mini 条时关掉：模糊每帧都要重算，看不见的时候不该花这个钱
            intensity={expanded ? 0 : MINI.blur.intensity}
            blurReductionFactor={MINI.blur.reduction}
            tint={scheme === 'dark' ? 'dark' : 'light'}
            pointerEvents="none"
            style={[StyleSheet.absoluteFill, styles.miniBlur]}
          >
            <View style={[StyleSheet.absoluteFill, { backgroundColor: colors.floating }]} />
          </BlurView>
          {/* 垫在最下面：缩略图和文字不接触摸，点到它们就是点到这里；按钮在上面，互不干扰 */}
          <Pressable style={StyleSheet.absoluteFill} onPress={expandFromTap} accessibilityRole="button" accessibilityLabel="展开播放页">
            <View />
          </Pressable>
          <Animated.View
            pointerEvents="none"
            style={[styles.miniThumb, { backgroundColor: colors.surface }, miniThumbVisible]}
            onLayout={(e) => {
              // mini 条是绝对定位的，缩略图在屏幕上的位置可以直接算出来
              const { x, y, width, height } = e.nativeEvent.layout;
              miniThumbRect.set({ x: MINI.inset + 1 + x, y: H - miniBottom - MINI.height + 1 + y, width, height });
            }}
          >
            <MiniDisc uri={cover} seed={song.name} visible={!expanded} />
          </Animated.View>
          <View style={styles.miniTextWrap} pointerEvents="none">
            <Animated.View style={miniText}>
              <Text variant="miniSong" ink="inkStrong" numberOfLines={1}>
                {song.name}
              </Text>
              <MiniSub song={song} />
            </Animated.View>
            <MiniProgress />
          </View>
          <PlayButton size={44} compact />
          <Pressable onPress={() => skip(1)} style={styles.miniBtn} accessibilityLabel="下一首">
            <Icon name="next" size={20} />
          </Pressable>
        </Animated.View>
      </GestureDetector>
    </>
  );
}

// -------------------------------------------------------------------- 子组件

/** 喜欢：放在右上角，封面和歌词两种状态下都够得着 */
function LoveButton({ song }: { song: MusicInfo }) {
  const loved = useIsLoved(song.id);
  return (
    <Pressable
      onPress={() => toggleLove(song)}
      style={styles.icon}
      accessibilityRole="button"
      accessibilityState={{ selected: loved }}
      accessibilityLabel={loved ? '取消喜欢' : '喜欢'}
    >
      <Icon name="heart" ink={loved ? 'accent' : 'inkStrong'} filled={loved} />
    </Pressable>
  );
}

/** mini 条的唱片：封面切圆，播放时匀速转，暂停时停在当前角度。中心孔和唱纹不跟着转 */
function MiniDisc({ uri, seed, visible }: { uri: string | null | undefined; seed: string; visible: boolean }) {
  const { colors, reducedMotion } = useTheme();
  const playing = usePlayer((s) => s.state === 'playing');
  const spinning = playing && visible && !reducedMotion;
  const angle = useSharedValue(0);

  useEffect(() => {
    if (!spinning) return;
    const from = angle.value % 360;
    angle.set(withRepeat(withTiming(from + 360, { duration: disc.period, easing: Easing.linear }), -1, false));
    return () => cancelAnimation(angle);
  }, [spinning, angle]);

  const spin = useAnimatedStyle(() => ({ transform: [{ rotate: `${angle.value}deg` }] }));

  return (
    <>
      <Animated.View style={[StyleSheet.absoluteFill, spin]}>
        <Cover uri={uri} seed={seed} style={StyleSheet.absoluteFill} />
      </Animated.View>
      <View style={[styles.discGroove, { borderColor: colors.hairStrong }]} />
      <View style={[styles.discHole, { backgroundColor: colors.bg, borderColor: colors.hairStrong }]} />
    </>
  );
}

type FaceState = {
  /** 歌曲 id → 角色：0 当前，-1 上一首，1 下一首，2 上下都是它（队列只有两首时） */
  roles: Record<string, number>;
  /** 正在淡出的上一首（按钮切歌） */
  leaving: string | null;
};

function faceState(prev: MusicInfo | null, cur: MusicInfo | null, next: MusicInfo | null, leaving: MusicInfo | null): FaceState {
  const roles: Record<string, number> = {};
  if (prev) roles[prev.id] = -1;
  if (next) roles[next.id] = next.id === prev?.id ? 2 : 1;
  if (cur) roles[cur.id] = 0;
  return { roles, leaving: leaving && leaving.id !== cur?.id ? leaving.id : null };
}

/** 去掉空的和重复的（队列很短时上一首、下一首可能是同一首） */
function uniqueSongs(list: (MusicInfo | null | undefined)[]): MusicInfo[] {
  const out: MusicInfo[] = [];
  for (const s of list) if (s && !out.some((o) => o.id === s.id)) out.push(s);
  return out;
}

/**
 * 一首歌的封面层。所有层结构相同（共享元素展开、倾斜、Ken Burns、暂停压暗），
 * 角色变了也不会重新挂载，图片不会重新加载。显示与否只看 faces 里的角色和滑动位移。
 */
function Face({
  song,
  layer,
  current,
  faces,
  fade,
  swipeX,
  tiltX,
  tiltY,
  W,
  H,
}: {
  song: MusicInfo;
  /** 叠放层级：1 相邻，2 当前，3 正在淡出 */
  layer: number;
  current: boolean;
  faces: SharedValue<FaceState>;
  fade: SharedValue<number>;
  swipeX: SharedValue<number>;
  tiltX: SharedValue<number>;
  tiltY: SharedValue<number>;
  W: number;
  H: number;
}) {
  const { colors, reducedMotion } = useTheme();
  const id = song.id;

  const face = useAnimatedStyle(() => {
    const { roles, leaving } = faces.value;
    if (leaving === id) return { opacity: 1 - fade.value, transform: [{ scale: 1 }] };
    const r = roles[id];
    const p = Math.min(1, Math.abs(swipeX.value) / W);
    const zoom = reducedMotion ? 0 : swipe.incomingZoom;
    // 当前这首：滑动时按比例淡出；按钮切歌时垫在淡出的上一首下面，从微微放大落回
    if (r === 0) return { opacity: 1 - p, transform: [{ scale: 1 + zoom * (leaving ? 1 - fade.value : 0) }] };
    if (r === -1 || r === 1 || r === 2) {
      // 往左拖露出下一首，往右拖露出上一首
      const show = playerOpen.value > 0.999 && (r === 2 ? Math.abs(swipeX.value) > 0.5 : swipeX.value * r < -0.5);
      return { opacity: show ? 1 : 0, transform: [{ scale: 1 + zoom * (1 - p) }] };
    }
    return { opacity: 0, transform: [{ scale: 1 }] };
  });

  // 共享元素：从 mini 唱片的位置长成整屏（相邻的层只在全屏时露出，这时是整屏）
  const box = useAnimatedStyle(() => {
    const p = playerOpen.value;
    const q = lyricsOpen.value;
    const t = miniThumbRect.value;
    const w = t.width + (W - t.width) * p;
    const h = t.height + (H - t.height) * p;
    const x = t.x + (0 - t.x) * p;
    const y = t.y + (0 - t.y) * p;
    const k = 1 + lyr.coverZoom * q;
    return {
      opacity: clamp(p / expand.thumbFade, 0, 1) * (1 - q),
      width: W,
      height: H,
      transform: [
        { translateX: x + (w / 2) * (1 - k) },
        { translateY: y - lyr.coverLift * q + (h / 2) * (1 - k) },
        { scaleX: (w / W) * k },
        { scaleY: (h / H) * k },
      ],
      transformOrigin: 'top left',
      borderRadius: interpolate(p, [0, 0.2], [radius.thumb, 0], 'clamp'),
    };
  });
  // 内层正方形：反向缩放保持比例
  const inner = useAnimatedStyle(() => {
    const p = playerOpen.value;
    const t = miniThumbRect.value;
    const w = t.width + (W - t.width) * p;
    const h = t.height + (H - t.height) * p;
    const sx = w / W;
    const sy = h / H;
    const s = Math.max(w, h);
    return { transform: [{ scaleX: s / (H * sx) }, { scaleY: s / (H * sy) }] };
  });
  // 按住时的倾斜，只给当前这首：放大一点，盖住倾斜后露出来的边
  const tilt = useAnimatedStyle(() => {
    const { maxTilt, zoom, perspective } = depth.coverTilt;
    const on = faces.value.roles[id] === 0 && faces.value.leaving !== id ? 1 : 0;
    const rx = tiltX.value * on;
    const ry = tiltY.value * on;
    const a = Math.max(Math.abs(rx), Math.abs(ry)) / maxTilt;
    return { transform: [{ perspective }, { rotateX: `${rx}deg` }, { rotateY: `${ry}deg` }, { scale: 1 + zoom * a }] };
  });

  return (
    <Animated.View pointerEvents="none" style={[StyleSheet.absoluteFill, { zIndex: layer }, face]}>
      <Animated.View style={[styles.slot, { backgroundColor: colors.surface }, box]}>
        <Animated.View style={[styles.par, { left: (W - H) / 2, width: H, height: H }, inner]}>
          <Animated.View style={[StyleSheet.absoluteFill, tilt]}>
            <KenBurns song={song} active={current} />
          </Animated.View>
        </Animated.View>
        <PauseDim />
      </Animated.View>
    </Animated.View>
  );
}

/**
 * Ken Burns：scale 1 → 1.1 并平移 ±2.4%，26s 往返，暂停时停住；方向由封面 seed 决定。
 * 只有当前这首在动；不是当前的层停在原地（每层是一首歌，换歌不用归零）
 */
function KenBurns({ song, active }: { song: MusicInfo; active: boolean }) {
  const { reducedMotion } = useTheme();
  const playing = usePlayer((s) => s.state === 'playing');
  const cover = useCoverUrl(song);
  const t = useSharedValue(0);
  const { dx, dy } = kbDirection(song.id);

  useEffect(() => {
    if (!active || !playing || reducedMotion) {
      cancelAnimation(t);
      return;
    }
    const remaining = (1 - (t.value % 1)) * kenBurns.period;
    t.set(withRepeat(withTiming(1, { duration: remaining, easing: Easing.inOut(Easing.ease) }), -1, true));
    return () => cancelAnimation(t);
  }, [active, playing, reducedMotion, t]);

  const style = useAnimatedStyle(() => ({
    transform: [{ scale: 1 + kenBurns.zoom * t.value }, { translateX: `${dx * t.value}%` }, { translateY: `${dy * t.value}%` }],
  }));

  return (
    <Animated.View style={[StyleSheet.absoluteFill, style]}>
      <Cover uri={cover} seed={song.name} style={StyleSheet.absoluteFill} />
    </Animated.View>
  );
}

function kbDirection(seed: string): { dx: number; dy: number } {
  let h = 2166136261;
  for (const c of seed) {
    h ^= c.charCodeAt(0);
    h = Math.imul(h, 16777619);
  }
  h >>>= 0;
  const pan = kenBurns.pan * 100;
  return { dx: (((h % 7) - 3) / 3) * pan, dy: ((((h >> 3) % 5) - 2) / 2) * pan };
}

function PauseDim() {
  const { colors } = useTheme();
  const paused = usePlayer((s) => s.state === 'paused');
  const v = useSharedValue(0);
  useEffect(() => {
    v.set(withTiming(paused ? colors.pauseDim : 0, { duration: 520, easing: Easing.bezier(...curve) }));
  }, [paused, colors.pauseDim, v]);
  const style = useAnimatedStyle(() => ({ opacity: v.value }));
  return <Animated.View pointerEvents="none" style={[StyleSheet.absoluteFill, styles.black, style]} />;
}

/** 上拉歌词后的背景：封面缩到很小再放大并模糊（一次性模糊，不对滚动内容做实时毛玻璃） */
function BlurBackdrop({ song, style }: { song: MusicInfo; style: object }) {
  const { colors } = useTheme();
  const cover = useCoverUrl(song);
  return (
    <Animated.View pointerEvents="none" style={[StyleSheet.absoluteFill, { backgroundColor: colors.bg }, style]}>
      {cover ? <Image source={{ uri: cover }} style={[StyleSheet.absoluteFill, styles.blurImg]} blurRadius={34} contentFit="cover" /> : null}
      <View style={[StyleSheet.absoluteFill, { backgroundColor: colors.bg, opacity: 0.5 }]} />
    </Animated.View>
  );
}

function SongInfo({ song }: { song: MusicInfo }) {
  const index = usePlayer((s) => s.index);
  const total = usePlayer((s) => s.queue.length);
  return (
    <View style={styles.infoInner}>
      <Text variant="number" ink="inkFaint">
        No. {String(index + 1).padStart(2, '0')} / {String(total).padStart(2, '0')}
      </Text>
      <Text variant="playerTitle" ink="inkStrong" numberOfLines={2} style={styles.title}>
        {song.name}
      </Text>
      <Text variant="body" ink="inkBody">
        {song.singer}
      </Text>
      <Text variant="album" ink="inkMuted" numberOfLines={1}>
        {albumOf(song)}
      </Text>
      <Meta song={song} />
    </View>
  );
}

function phaseText(phase: NonNullable<LoadPhase>): string {
  switch (phase.kind) {
    case 'fallback': {
      const from = SOURCE_NAME[phase.from] ?? phase.from;
      return phase.to ? `${from}取链失败 · 正在换源到${SOURCE_NAME[phase.to] ?? phase.to}` : `${from}取链失败 · 正在其他平台找这首歌`;
    }
    case 'refresh':
      return '播放失败 · 正在重新取链';
    case 'buffer':
      return '正在缓冲';
    case 'fetch':
      return '正在取链';
  }
}

function Meta({ song }: { song: MusicInfo }) {
  const { colors } = useTheme();
  const state = usePlayer((s) => s.state);
  const phase = usePlayer((s) => s.phase);
  const quality = usePlayer((s) => s.quality);
  const via = usePlayer((s) => s.via);
  const openSheet = useShell((s) => s.openSheet);
  if (state === 'loading' && phase) {
    const text = phaseText(phase);
    return (
      <View style={styles.metaRow}>
        <View style={[styles.dot, { backgroundColor: colors.accent }]} />
        <Text variant="meta" ink="inkMuted">
          {text}…
        </Text>
      </View>
    );
  }
  const line = [
    quality ? (QUALITY_LABEL[quality] ?? quality) : null,
    SOURCE_NAME[song.source] ?? song.source,
    via ? `换源自${SOURCE_NAME[via] ?? via}` : null,
  ]
    .filter(Boolean)
    .join(' · ');
  const canPick = isOnline(song);
  return (
    <Pressable onPress={canPick ? () => openSheet({ kind: 'quality', songId: song.id }) : undefined} accessibilityLabel={canPick ? '切换音质' : undefined}>
      <Text variant="meta" ink={canPick ? 'inkMuted' : 'inkFaint'} style={styles.meta}>
        {line}
      </Text>
    </Pressable>
  );
}

const MINI_PHASE: Record<NonNullable<LoadPhase>['kind'], string> = {
  fetch: '正在取链…',
  fallback: '正在换源…',
  refresh: '正在重新取链…',
  buffer: '正在缓冲…',
};

function MiniSub({ song }: { song: MusicInfo }) {
  const phase = usePlayer((s) => (s.state === 'loading' ? (s.phase?.kind ?? 'fetch') : null));
  return (
    <Text variant="uiSmall" ink={phase ? 'inkFaint' : 'inkMuted'} numberOfLines={1}>
      {phase ? MINI_PHASE[phase] : song.singer}
    </Text>
  );
}

const AnimatedTextInput = Animated.createAnimatedComponent(TextInput);

/** 进度条：底条 + ember 填充（scaleX）+ 圆点；拖动可以 seek。时间文字用 animatedProps 更新，不重渲染 */
/** 正在取链（还没有声音）时进度条换成扫描光带；缓冲、重新取链时保留进度，光带叠在上面 */
function useFetching(): { loading: boolean; fetching: boolean } {
  const loading = usePlayer((s) => s.state === 'loading');
  const fetching = usePlayer((s) => s.state === 'loading' && (s.phase?.kind === 'fetch' || s.phase?.kind === 'fallback'));
  return { loading, fetching };
}

function SeekBar({ width }: { width: number }) {
  const { colors } = useTheme();
  const { loading, fetching } = useFetching();
  const seek = usePlayer((s) => s.seek);
  const scrub = useSharedValue(-1);

  const p = useDerivedValue(() => (scrub.value >= 0 ? scrub.value : progressOf(positionMs.value, durationMs.value)));
  const fill = useAnimatedStyle(() => ({ transform: [{ scaleX: p.value }] }));
  const knob = useAnimatedStyle(() => ({ transform: [{ translateX: p.value * width }] }));
  const cur = useAnimatedProps(() => {
    const text = formatTime(scrub.value >= 0 ? scrub.value * durationMs.value : positionMs.value);
    return { text, defaultValue: text } as object;
  });
  const dur = useAnimatedProps(() => {
    const text = durationMs.value > 0 ? formatTime(durationMs.value) : '--:--';
    return { text, defaultValue: text } as object;
  });

  const pan = usePanGesture({
    minDistance: 0,
    onBegin: (e) => {
      'worklet';
      scrub.set(clamp(e.x / width, 0, 1));
    },
    onUpdate: (e) => {
      'worklet';
      scrub.set(clamp(e.x / width, 0, 1));
    },
    onFinalize: () => {
      'worklet';
      // 时长还不知道时没法换算成位置，不 seek
      if (scrub.value >= 0 && durationMs.value > 0) {
        const target = scrub.value * durationMs.value;
        // 先在 UI 线程把位置放到目标上：JS 那边的 seek 要过几帧才写回来，
        // 这几帧里进度条会退回旧位置再跳过去，看着像闪了一下
        positionMs.set(target);
        scheduleOnRN(seek, target);
      }
      scrub.set(-1);
    },
  });

  return (
    <GestureDetector gesture={pan}>
      <View style={styles.seekBox}>
        <View style={[styles.track, { backgroundColor: colors.hairStrong }]}>
          <Animated.View style={[StyleSheet.absoluteFill, styles.fill, { backgroundColor: colors.accent, opacity: fetching ? 0 : 1 }, fill]} />
          {loading ? <LoadScan width={width} /> : null}
        </View>
        <Animated.View
          style={[styles.knob, { backgroundColor: colors.accent, opacity: fetching ? 0 : 1 }, knob]}
        />
        <View style={styles.times}>
          <AnimatedTextInput editable={false} style={[type.duration, styles.time, { color: colors.inkFaint }]} animatedProps={cur} />
          <AnimatedTextInput editable={false} style={[type.duration, styles.time, { color: colors.inkFaint }]} animatedProps={dur} />
        </View>
      </View>
    </GestureDetector>
  );
}

/** I8：取链中，一段 ember 光带在进度条上来回扫 */
function LoadScan({ width }: { width: number }) {
  const { colors, reducedMotion } = useTheme();
  const x = useSharedValue(0);
  const w = choreography.loading.scanWidth;
  useEffect(() => {
    if (reducedMotion) {
      x.set(0.35);
      return;
    }
    x.set(0);
    x.set(withRepeat(withTiming(1, { duration: choreography.loading.scan, easing: Easing.linear }), -1, false));
    return () => cancelAnimation(x);
  }, [reducedMotion, x]);
  const style = useAnimatedStyle(() => ({ transform: [{ translateX: -w + x.value * (width + w) }] }));
  return (
    <Animated.View
      style={[
        styles.scan,
        { width: w, experimental_backgroundImage: `linear-gradient(90deg, transparent, ${colors.accent}, transparent)` },
        style,
      ]}
    />
  );
}

function MiniProgress() {
  const { colors } = useTheme();
  const { loading, fetching } = useFetching();
  const fill = useAnimatedStyle(() => ({ transform: [{ scaleX: progressOf(positionMs.value, durationMs.value) }] }));
  return (
    <View style={[styles.miniBar, { backgroundColor: colors.hair }]}>
      <Animated.View
        style={[StyleSheet.absoluteFill, styles.fill, { backgroundColor: colors.accent, opacity: fetching ? 0 : 1 }, fill]}
      />
      {loading ? <LoadScan width={200} /> : null}
    </View>
  );
}

/** I5 播放 / 暂停 / 取链中：三层叠放，只切 opacity + scale */
function PlayButton({ size, compact }: { size: number; compact?: boolean }) {
  const { colors } = useTheme();
  const state = usePlayer((s) => s.state);
  const toggle = usePlayer((s) => s.toggle);
  const iconSize = compact ? 20 : 26;
  return (
    <Pressable
      onPress={toggle}
      accessibilityLabel={state === 'playing' ? '暂停' : '播放'}
      style={[
        styles.play,
        { width: size, height: size },
        // 播放页的大播放键：微微凸起的一枚圆片（卡片底 + 顶部反光 + 阴影），mini 条上的不加
        !compact && {
          borderWidth: hairline,
          borderColor: colors.hairStrong,
          borderRadius: radius.pill,
          backgroundColor: colors.card,
          experimental_backgroundImage: `linear-gradient(180deg, ${colors.sheen}, transparent 55%)`,
          boxShadow: colors.shadowCard,
        },
      ]}
    >
      <Layer on={state === 'paused'}>
        <View style={{ marginLeft: compact ? 2 : 3 }}>
          <Icon name="play" size={iconSize} />
        </View>
      </Layer>
      <Layer on={state === 'playing'}>
        <Icon name="pause" size={iconSize} />
      </Layer>
      <Layer on={state === 'loading'}>
        <Spinner size={iconSize} spinning={state === 'loading'} />
      </Layer>
    </Pressable>
  );
}

function Layer({ on, children }: { on: boolean; children: React.ReactNode }) {
  const { reducedMotion } = useTheme();
  const style = useAnimatedStyle(() => ({
    opacity: withTiming(on ? 1 : 0, { duration: 160 }),
    transform: [{ scale: reducedMotion ? 1 : withTiming(on ? 1 : 0.7, { duration: 320, easing: Easing.bezier(...curve) }) }],
  }));
  return <Animated.View style={[styles.layer, style]}>{children}</Animated.View>;
}

function ModeButton() {
  const mode = usePlayer((s) => s.mode);
  const cycle = usePlayer((s) => s.cycleMode);
  const name = mode === 'single-loop' ? 'repeat1' : mode === 'random' ? 'shuffle' : mode === 'sequence' ? 'sequence' : 'repeat';
  return (
    <Pressable onPress={cycle} style={styles.icon} accessibilityLabel="播放模式">
      <Icon name={name} size={20} ink="inkMuted" />
    </Pressable>
  );
}

export { NowPlayingBars };

const styles = StyleSheet.create({
  flex: { flex: 1, minWidth: 0 },
  dim: { backgroundColor: '#000' },
  black: { backgroundColor: '#000' },
  slot: { position: 'absolute', left: 0, top: 0, overflow: 'hidden' },
  par: { position: 'absolute', top: 0 },
  blurImg: { transform: [{ scale: 1.1 }] },

  head: {
    position: 'absolute',
    left: 0,
    right: 0,
    height: layout.headerHeight,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 10,
  },
  kicker: { flex: 1, alignItems: 'center' },
  icon: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
  /** 顶部左右两组按钮：右边是喜欢和更多，左边收起按钮占同样的宽度 */
  side: { width: 88, flexDirection: 'row' },
  sideEnd: { justifyContent: 'flex-end' },
  compact: {
    position: 'absolute',
    left: 58,
    right: 102,
    height: 44,
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.m,
  },
  compactCover: { width: 40, height: 40 },

  lyrics: { position: 'absolute', left: 0, right: 0 },
  info: { position: 'absolute', left: layout.pagePad, right: layout.pagePad },
  infoInner: { gap: 6 },
  title: { marginTop: 2 },
  meta: { marginTop: space.s },
  metaRow: { flexDirection: 'row', alignItems: 'center', gap: space.s, marginTop: space.s },
  dot: { width: 5, height: 5, borderRadius: radius.pill },

  seek: { position: 'absolute', left: layout.pagePad, right: layout.pagePad, height: 40 },
  seekBox: { height: 40 },
  track: { position: 'absolute', left: 0, right: 0, top: 10, height: 1, overflow: 'hidden' },
  fill: { transformOrigin: 'left' },
  knob: { position: 'absolute', left: -3.5, top: 7, width: 7, height: 7, borderRadius: radius.pill },
  times: { position: 'absolute', left: 0, right: 0, top: 18, flexDirection: 'row', justifyContent: 'space-between' },
  time: { padding: 0, fontFamily: fontFamily.mono },
  scan: { position: 'absolute', top: 0, bottom: 0, left: 0, opacity: 0.9 },

  controls: {
    position: 'absolute',
    left: 12,
    right: 12,
    height: 72,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  skip: { width: P.skipButton, height: P.skipButton, alignItems: 'center', justifyContent: 'center' },
  play: { alignItems: 'center', justifyContent: 'center' },
  layer: { position: 'absolute' },
  hint: { position: 'absolute', left: 0, right: 0, flexDirection: 'row', justifyContent: 'center', alignItems: 'center', gap: 6 },

  mini: {
    position: 'absolute',
    left: MINI.inset,
    right: MINI.inset,
    height: MINI.height,
    borderRadius: radius.pill,
    borderWidth: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.m,
    paddingLeft: 9,
    paddingRight: space.s,
  },
  miniBlur: { borderRadius: radius.pill, overflow: 'hidden' },
  miniThumb: { width: MINI.thumb, height: MINI.thumb, borderRadius: radius.pill, overflow: 'hidden' },
  discGroove: {
    position: 'absolute',
    left: (MINI.thumb - MINI.discGroove) / 2,
    top: (MINI.thumb - MINI.discGroove) / 2,
    width: MINI.discGroove,
    height: MINI.discGroove,
    borderRadius: radius.pill,
    borderWidth: hairline,
  },
  discHole: {
    position: 'absolute',
    left: (MINI.thumb - MINI.discHole) / 2,
    top: (MINI.thumb - MINI.discHole) / 2,
    width: MINI.discHole,
    height: MINI.discHole,
    borderRadius: radius.pill,
    borderWidth: hairline,
  },
  miniTextWrap: { flex: 1, minWidth: 0, height: '100%', justifyContent: 'center', gap: 2 },
  miniBar: { position: 'absolute', left: 0, right: 4, bottom: 10, height: 1, overflow: 'hidden' },
  miniBtn: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
});
