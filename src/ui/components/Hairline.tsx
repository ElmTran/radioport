/**
 * 发丝线：1px 的 hair 或 hair-strong，代替阴影和卡片。
 */
import { View, type ViewStyle } from 'react-native';

import { useTheme } from '../theme';
import { hairline } from '../tokens';

type Props = {
  strong?: boolean;
  vertical?: boolean;
  style?: ViewStyle;
};

export function Hairline({ strong, vertical, style }: Props) {
  const { colors } = useTheme();
  const backgroundColor = strong ? colors.hairStrong : colors.hair;
  return (
    <View
      style={[vertical ? { width: hairline, alignSelf: 'stretch' } : { height: hairline }, { backgroundColor }, style]}
    />
  );
}
