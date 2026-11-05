/**
 * 博客的光圈标志：六片叶片 + 外圈。取链中时叶片转动（I8）。
 * 路径算法和 design/demos/b-physical.html 的 aperturePath 一致。
 */
import { useEffect } from 'react';
import Animated, {
  cancelAnimation,
  Easing,
  useAnimatedStyle,
  useSharedValue,
  withRepeat,
  withTiming,
} from 'react-native-reanimated';
import Svg, { Circle, ClipPath, Defs, G, Path } from 'react-native-svg';

import { useTheme } from '../theme';
import { choreography, icon } from '../tokens';

function aperturePath(inner = 3.6, rotation = 0.35, rim = 9.3, cx = 12, cy = 12): string {
  const half = Math.tan(Math.PI / 6);
  const reach = Math.sqrt(rim * rim - inner * inner);
  let d = '';
  for (let i = 0; i < 6; i++) {
    const a = rotation + (i * Math.PI) / 3;
    const tx = cx + inner * Math.cos(a);
    const ty = cy + inner * Math.sin(a);
    const dx = -Math.sin(a);
    const dy = Math.cos(a);
    const x0 = tx - inner * half * dx;
    const y0 = ty - inner * half * dy;
    d += `M${x0.toFixed(2)} ${y0.toFixed(2)}L${(tx + reach * dx).toFixed(2)} ${(ty + reach * dy).toFixed(2)}`;
  }
  return d;
}

const BLADES = aperturePath();

type Props = { size?: number; spinning?: boolean; color?: string };

export function Aperture({ size = icon.size, spinning = true, color }: Props) {
  const { colors, reducedMotion } = useTheme();
  const stroke = color ?? colors.inkStrong;
  const r = useSharedValue(0);

  useEffect(() => {
    if (!spinning || reducedMotion) {
      cancelAnimation(r);
      return;
    }
    r.value = withRepeat(withTiming(r.value + 360, { duration: choreography.loading.aperture, easing: Easing.linear }), -1, false);
    return () => cancelAnimation(r);
  }, [spinning, reducedMotion, r]);

  const blades = useAnimatedStyle(() => ({ transform: [{ rotate: `${r.value}deg` }] }));

  const svgProps = {
    width: size,
    height: size,
    viewBox: '0 0 24 24',
    fill: 'none',
    stroke,
    strokeWidth: icon.stroke,
    strokeLinecap: 'round' as const,
    strokeLinejoin: 'round' as const,
  };

  return (
    <Animated.View style={{ width: size, height: size }}>
      <Animated.View style={[{ position: 'absolute', width: size, height: size }, blades]}>
        <Svg {...svgProps}>
          <Defs>
            <ClipPath id="aperture-clip">
              <Circle cx={12} cy={12} r={9.3} />
            </ClipPath>
          </Defs>
          <G clipPath="url(#aperture-clip)">
            <Path d={BLADES} />
          </G>
        </Svg>
      </Animated.View>
      <Svg {...svgProps} style={{ position: 'absolute' }}>
        <Circle cx={12} cy={12} r={9.3} />
      </Svg>
    </Animated.View>
  );
}
