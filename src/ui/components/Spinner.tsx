/**
 * 加载图标：一张转动的小唱片（2026-11-07 用户决定，代替原来的光圈：这是音乐播放器，和摄影关系不大）。
 * 外圈、中心标签、中心孔不动，两道反光弧在转，看起来就是唱片在转。和 App 图标、mini 条的唱片是同一个样子。
 * 线宽、圆头和其他图标一致（icon.stroke）。减少动效时停住不转。
 */
import { useEffect } from 'react';
import Animated, { cancelAnimation, Easing, useAnimatedStyle, useSharedValue, withRepeat, withTiming } from 'react-native-reanimated';
import Svg, { Circle, Path } from 'react-native-svg';

import { useTheme } from '../theme';
import { choreography, icon } from '../tokens';

type Props = { size?: number; spinning?: boolean; color?: string };

/** 两道反光弧：唱片右上、左下各一段，圆心 (12,12)，半径 6.6 */
const GLINTS = 'M16.7 7.3A6.6 6.6 0 0 1 18.6 12M7.3 16.7A6.6 6.6 0 0 1 5.4 12';

export function Spinner({ size = icon.size, spinning = true, color }: Props) {
  const { colors, reducedMotion } = useTheme();
  const stroke = color ?? colors.inkStrong;
  const r = useSharedValue(0);

  useEffect(() => {
    if (!spinning || reducedMotion) {
      cancelAnimation(r);
      return;
    }
    r.set(withRepeat(withTiming(r.value + 360, { duration: choreography.loading.spin, easing: Easing.linear }), -1, false));
    return () => cancelAnimation(r);
  }, [spinning, reducedMotion, r]);

  const glints = useAnimatedStyle(() => ({ transform: [{ rotate: `${r.value}deg` }] }));

  const svgProps = {
    width: size,
    height: size,
    viewBox: '0 0 24 24',
    fill: 'none',
    stroke,
    strokeWidth: icon.stroke,
    strokeLinecap: 'round' as const,
  };

  return (
    <Animated.View style={{ width: size, height: size }}>
      <Svg {...svgProps} style={{ position: 'absolute' }}>
        <Circle cx={12} cy={12} r={9.3} />
        <Circle cx={12} cy={12} r={2.6} />
        <Circle cx={12} cy={12} r={0.6} fill={stroke} />
      </Svg>
      <Animated.View style={[{ position: 'absolute', width: size, height: size }, glints]}>
        <Svg {...svgProps}>
          <Path d={GLINTS} />
        </Svg>
      </Animated.View>
    </Animated.View>
  );
}
