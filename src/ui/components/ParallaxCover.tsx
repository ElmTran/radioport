/**
 * 列表视差封面（DESIGN.md §7.5）：图片在裁切框里上下各多留 7%，
 * 按封面中心离视口中心的距离反向平移。只改 transform，UI 线程计算。
 */
import { useState } from 'react';
import { StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';
import Animated, { useAnimatedStyle, type SharedValue } from 'react-native-reanimated';

import { parallaxOffset } from '../motion/physics';
import { useTheme } from '../theme';
import { choreography, radius } from '../tokens';
import { Cover } from './Cover';

const { overscan } = choreography.listParallax;

type Props = {
  uri?: string | null;
  seed: string;
  /** 所在滚动容器的 scrollY */
  scrollY: SharedValue<number>;
  viewportHeight: number;
  /** 这个封面在滚动内容里的 y（由父级 onLayout 给出，内容坐标） */
  contentY: number;
  style?: StyleProp<ViewStyle>;
  /** 封面卡片（歌单墙、榜单、歌单广场）：圆角 + 阴影 */
  card?: boolean;
};

export function ParallaxCover({ uri, seed, scrollY, viewportHeight, contentY, style, card }: Props) {
  const { colors, reducedMotion } = useTheme();
  const [h, setH] = useState(0);

  const shift = useAnimatedStyle(() => {
    if (reducedMotion || h === 0) return { transform: [{ translateY: 0 }] };
    const center = contentY + h / 2 - scrollY.value;
    return { transform: [{ translateY: parallaxOffset(center, viewportHeight, h, overscan) }] };
  });

  return (
    <View style={[styles.clip, { backgroundColor: colors.surface }, card && { borderRadius: radius.card, boxShadow: colors.shadowCard }, style]} onLayout={(e) => setH(e.nativeEvent.layout.height)}>
      <Animated.View style={[styles.inner, shift]}>
        <Cover uri={uri} seed={seed} style={StyleSheet.absoluteFill} />
      </Animated.View>
    </View>
  );
}

const styles = StyleSheet.create({
  clip: { overflow: 'hidden' },
  inner: { position: 'absolute', left: 0, right: 0, top: `${-overscan * 100}%`, bottom: `${-overscan * 100}%` },
});
