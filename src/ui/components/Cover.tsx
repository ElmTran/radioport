/**
 * 封面。expo-image 负责磁盘缓存和切换时的交叉淡化。
 * 加载失败或没有地址时，用 seed 生成的低饱和渐变兜底，再叠一个大号文楷首字（DESIGN.md §7.6）。
 */
import { Image, type ImageStyle } from 'expo-image';
import { useState } from 'react';
import { StyleSheet, Text, View, type StyleProp, type ViewStyle } from 'react-native';

import { duration, fontFamily, photo, radius } from '../tokens';

type Props = {
  uri?: string | null;
  /** 兜底渐变和首字的依据，通常用歌名或歌单名 */
  seed: string;
  /** 兜底时叠在上面的字；不给就取 seed 的第一个字 */
  glyph?: string | null;
  style?: StyleProp<ViewStyle>;
  imageStyle?: StyleProp<ImageStyle>;
  rounded?: boolean;
  /** 兜底首字的字号，按封面大小给 */
  glyphSize?: number;
  onLoad?: (size: { width: number; height: number }) => void;
};

export function Cover({ uri, seed, glyph, style, imageStyle, rounded, glyphSize, onLoad }: Props) {
  // 记住是哪个地址失败了，不是"失败过"：虚拟列表复用组件时，下一首歌的封面不能跟着显示兜底
  const [failedUri, setFailedUri] = useState<string | null>(null);
  const showFallback = !uri || failedUri === uri;
  const [c1, c2, angle] = fallbackColors(seed);

  return (
    <View style={[styles.box, rounded && styles.rounded, style]}>
      <View
        style={[
          StyleSheet.absoluteFill,
          { experimental_backgroundImage: `linear-gradient(${angle}deg, ${c1}, ${c2})` },
        ]}
      />
      {showFallback ? (
        glyphSize ? (
          <View style={styles.glyphWrap} pointerEvents="none">
            <GlyphText size={glyphSize} text={(glyph ?? seed).slice(0, 1)} />
          </View>
        ) : null
      ) : (
        <Image
          source={{ uri }}
          style={[StyleSheet.absoluteFill, imageStyle]}
          contentFit="cover"
          transition={duration.move}
          recyclingKey={uri}
          onError={() => setFailedUri(uri)}
          onLoad={(e) => onLoad?.({ width: e.source.width, height: e.source.height })}
        />
      )}
    </View>
  );
}

function GlyphText({ size, text }: { size: number; text: string }) {
  return (
    <Text
      style={{
        fontFamily: fontFamily.zh,
        fontSize: size,
        lineHeight: size,
        color: photo.onPhoto,
        opacity: 0.16,
      }}
    >
      {text}
    </Text>
  );
}

/** FNV-1a，和示例的 seedHash 一致，保证同一首歌在示例和 App 里兜底颜色相同 */
export function seedHash(seed: string): number {
  let h = 2166136261;
  for (const c of seed) {
    h ^= c.charCodeAt(0);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

function fallbackColors(seed: string): [string, string, number] {
  const h = seedHash(seed);
  const hue = h % 360;
  const hue2 = (hue + 30 + ((h >> 9) % 60)) % 360;
  return [`hsl(${hue}, 24%, 34%)`, `hsl(${hue2}, 20%, 14%)`, 135 + ((h >> 3) % 90)];
}

const styles = StyleSheet.create({
  box: { overflow: 'hidden' },
  rounded: { borderRadius: radius.thumb },
  glyphWrap: { position: 'absolute', top: 0, right: 0, bottom: 0, left: 0, justifyContent: 'flex-end', paddingLeft: '10%', paddingBottom: '4%' },
});
