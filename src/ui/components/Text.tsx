/**
 * 文字。只接受 tokens 里的层级和颜色名，不直接传字号和色值。
 */
import { Text as RNText, type TextProps as RNTextProps } from 'react-native';

import { useTheme } from '../theme';
import { photo, type, type Palette, type TypeVariant } from '../tokens';

type InkName = keyof Pick<
  Palette,
  'inkStrong' | 'ink' | 'inkBody' | 'inkMuted' | 'inkFaint' | 'accent'
> | 'onPhoto' | 'onPhotoMuted';

export type TextProps = RNTextProps & {
  variant?: TypeVariant;
  ink?: InkName;
};

export function Text({ variant = 'body', ink = 'ink', style, ...rest }: TextProps) {
  const { colors } = useTheme();
  const color =
    ink === 'onPhoto' ? photo.onPhoto : ink === 'onPhotoMuted' ? photo.onPhotoMuted : colors[ink];
  return <RNText {...rest} style={[type[variant], { color }, style]} />;
}

/** 小标签：大写、0.32em 字距、ink-faint */
export function Kicker({ style, ...rest }: Omit<TextProps, 'variant'>) {
  return <Text variant="kicker" ink="inkFaint" style={style} {...rest} />;
}
