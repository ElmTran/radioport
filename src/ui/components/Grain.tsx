/**
 * 全局颗粒噪点：静态 Skia 分形噪声，铺满屏幕，不接收触摸。
 * 深色 3.5%、浅色 3% 并用 multiply 混合（DESIGN.md §2.3、§7.1）。
 * 只画一次，不做动画。
 */
import { Canvas, FractalNoise, Rect } from '@shopify/react-native-skia';
import { StyleSheet, useWindowDimensions } from 'react-native';

import { useTheme } from '../theme';

export function Grain() {
  const { width, height } = useWindowDimensions();
  const { colors, scheme } = useTheme();
  return (
    <Canvas pointerEvents="none" style={[StyleSheet.absoluteFill, { opacity: colors.grain }]}>
      <Rect x={0} y={0} width={width} height={height} blendMode={scheme === 'light' ? 'multiply' : 'srcOver'}>
        <FractalNoise freqX={0.9} freqY={0.9} octaves={3} />
      </Rect>
    </Canvas>
  );
}
