/**
 * 质感（2026-11-07 用户要的“透明磨砂、阴影”）：
 *
 * - GlassFill：悬浮层（面板、对话框、提示条、圆形返回键）的磨砂玻璃底。铺在容器里当背景，
 *   内容照常写在容器里。容器自己负责圆角和阴影（useGlassFrame），不要 overflow: hidden。
 *   Android 上真模糊要把被模糊的页面包进 BlurTargetView（AppShell 里那一个），
 *   通过 BlurTargetProvider 传下来。盖在播放页上的面板模糊不到播放页（它不在 target 里），
 *   改用一次性模糊的封面当底（backdrop），和上拉歌词的背景同一个做法（TECH.md §5 第 4 条）。
 * - Card：页面里的卡片（设置分组、音源条目）：半透明亮一点的底、淡描边、顶部一道反光、阴影。
 *   不模糊，底下就是纯色背景，没什么可透的。
 */
import { BlurView } from 'expo-blur';
import { Image } from 'expo-image';
import { createContext, use, type ComponentRef, type ReactNode, type RefObject } from 'react';
import { StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';

import { useTheme } from '../theme';
import { hairline, layout, radius as R, space } from '../tokens';
import { Icon, type IconName } from './Icon';
import { Pressable } from './Pressable';

type Target = RefObject<ComponentRef<typeof View> | null>;

const BlurTargetContext = createContext<Target | null>(null);

export function BlurTargetProvider({ target, children }: { target: Target; children: ReactNode }) {
  return <BlurTargetContext value={target}>{children}</BlurTargetContext>;
}

type Shape = { radius?: number; top?: boolean };

function shapeOf({ radius = R.panel, top }: Shape): ViewStyle {
  return top ? { borderTopLeftRadius: radius, borderTopRightRadius: radius } : { borderRadius: radius };
}

/**
 * 玻璃底。
 * - mode 'live'（默认）：实时模糊底下的页面。只能用在 BlurTargetView 外面的层（面板、对话框、提示条）。
 * - mode 'flat'：不模糊，半透明底 + 反光 + 描边。给 target 里面的东西用（推入页的圆形按钮、多选条），
 *   模糊自己所在的页面会递归。
 * - backdrop 传了（哪怕是 null）就不实时模糊：有地址时铺模糊过的这张图，没有就只有底色。
 */
export function GlassFill({ radius, top, backdrop, mode = 'live' }: Shape & { backdrop?: string | null; mode?: 'live' | 'flat' }) {
  const { colors, scheme } = useTheme();
  const target = use(BlurTargetContext);
  const shape = shapeOf({ radius, top });
  const { intensity, reduction, backdropRadius } = layout.glass;
  const live = backdrop === undefined && mode === 'live' && target;

  return (
    <>
      <View pointerEvents="none" style={[StyleSheet.absoluteFill, shape, styles.clip]}>
        {backdrop ? <Image source={{ uri: backdrop }} style={StyleSheet.absoluteFill} blurRadius={backdropRadius} contentFit="cover" /> : null}
        {live ? (
          <BlurView
            blurTarget={target}
            blurMethod="dimezisBlurViewSdk31Plus"
            intensity={intensity}
            blurReductionFactor={reduction}
            tint={scheme === 'dark' ? 'dark' : 'light'}
            style={StyleSheet.absoluteFill}
          />
        ) : null}
        <View style={[StyleSheet.absoluteFill, { backgroundColor: live || backdrop ? colors.glass : colors.floating }]} />
        <View style={[StyleSheet.absoluteFill, { experimental_backgroundImage: `linear-gradient(180deg, ${colors.sheen}, transparent 42%)` }]} />
      </View>
      <View pointerEvents="none" style={[StyleSheet.absoluteFill, shape, { borderWidth: hairline, borderColor: colors.cardEdge }, top && styles.noBottom]} />
    </>
  );
}

/** 悬浮层容器的阴影和圆角：和 GlassFill 搭配。小东西（圆形按钮）用 card 那档阴影 */
export function useGlassFrame(shape: Shape & { shadow?: 'float' | 'card' } = {}): ViewStyle {
  const { colors } = useTheme();
  return { ...shapeOf(shape), boxShadow: shape.shadow === 'card' ? colors.shadowCard : colors.shadowFloat };
}

/** 推入页顶部的圆形按钮（返回、更多）：在 BlurTargetView 里面，只能用 flat 玻璃 */
export function RoundButton({ icon, onPress, label }: { icon: IconName; onPress: () => void; label: string }) {
  const frame = useGlassFrame({ radius: R.pill, shadow: 'card' });
  return (
    <Pressable onPress={onPress} style={[styles.round, frame]} accessibilityLabel={label}>
      <GlassFill radius={R.pill} mode="flat" />
      <Icon name={icon} size={20} />
    </Pressable>
  );
}

export function Card({ children, style, radius = R.card }: { children: ReactNode; style?: StyleProp<ViewStyle>; radius?: number }) {
  const { colors } = useTheme();
  return (
    <View style={[{ borderRadius: radius, boxShadow: colors.shadowCard }, style]}>
      <View
        pointerEvents="none"
        style={[
          StyleSheet.absoluteFill,
          {
            borderRadius: radius,
            borderWidth: hairline,
            borderColor: colors.cardEdge,
            backgroundColor: colors.card,
            experimental_backgroundImage: `linear-gradient(180deg, ${colors.sheen}, transparent 36%)`,
          },
        ]}
      />
      {children}
    </View>
  );
}

const styles = StyleSheet.create({
  clip: { overflow: 'hidden' },
  round: { width: space.xxxl, height: space.xxxl, alignItems: 'center', justifyContent: 'center' },
  noBottom: { borderBottomWidth: 0 },
});
