/**
 * 照片到背景的渐变遮罩（DESIGN.md §7.1）。用 RN 原生的 CSS 渐变，不需要额外依赖。
 */
import { View, type StyleProp, type ViewStyle } from 'react-native';

import { useTheme } from '../theme';
import { photoFade, rgba } from '../tokens';

type Props = {
  /** bottom：从透明渐到背景色（播放页底部、歌单大图）；top：顶部压一条，保证状态栏可读 */
  edge: 'bottom' | 'top';
  height?: number;
  style?: StyleProp<ViewStyle>;
};

export function PhotoFade({ edge, height, style }: Props) {
  const { colors } = useTheme();
  const fade = photoFade[edge];
  const stops = fade.stops.map(([at, a]) => `${rgba(colors.bgRgb, a)} ${Math.round(at * 100)}%`).join(', ');
  return (
    <View
      pointerEvents="none"
      style={[
        {
          position: 'absolute',
          left: 0,
          right: 0,
          height: height ?? fade.height,
          experimental_backgroundImage: `linear-gradient(180deg, ${stops})`,
        },
        edge === 'bottom' ? { bottom: 0 } : { top: 0 },
        style,
      ]}
    />
  );
}
