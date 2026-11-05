/**
 * S3 发现：平台切换、排行榜两列 3:2 卡片、歌单广场两列瀑布流。
 */
import { useState } from 'react';
import { StyleSheet, useWindowDimensions, View } from 'react-native';
import Animated, { useAnimatedScrollHandler, useSharedValue } from 'react-native-reanimated';

import { useShell } from '@/features/shell/state';
import { coverUrl, sample } from '@/store/sample';
import { Kicker, ParallaxCover, Pressable, Text } from '@/ui/components';
import { useTheme } from '@/ui/theme';
import { layout, photo, radius, space } from '@/ui/tokens';

export const PLATFORMS = [
  ['kw', '酷我'],
  ['kg', '酷狗'],
  ['tx', 'QQ音乐'],
  ['wy', '网易云'],
  ['mg', '咪咕'],
] as const;
const RATIOS = [1, 4 / 5, 5 / 4, 1, 3 / 4, 1];

export function PlatformTabs({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  const { colors } = useTheme();
  return (
    <View style={styles.plat}>
      {PLATFORMS.map(([k, name]) => (
        <Pressable key={k} onPress={() => onChange(k)} style={styles.platBtn} accessibilityState={{ selected: k === value }}>
          <Text variant="ui" ink={k === value ? 'inkStrong' : 'inkFaint'}>
            {name}
          </Text>
          {k === value ? <View style={[styles.platInd, { backgroundColor: colors.accent }]} /> : null}
        </Pressable>
      ))}
    </View>
  );
}

export function DiscoverPage({ bottomInset }: { bottomInset: number }) {
  const { height } = useWindowDimensions();
  const [plat, setPlat] = useState('wy');
  const push = useShell((s) => s.push);
  const scrollY = useSharedValue(0);
  const onScroll = useAnimatedScrollHandler((e) => {
    scrollY.set(e.contentOffset.y);
  });
  const [ys, setYs] = useState<Record<string, number>>({});
  const at = (key: string) => (e: { nativeEvent: { layout: { y: number } } }) => {
    const y = e.nativeEvent.layout.y;
    setYs((m) => (m[key] === y ? m : { ...m, [key]: y }));
  };

  const lists = sample.discover.songlists.map((l, i) => ({ ...l, i }));
  const cols: (typeof lists)[] = [[], []];
  lists.forEach((l, i) => cols[i % 2]?.push(l));

  return (
    <Animated.ScrollView onScroll={onScroll} scrollEventThrottle={16} contentContainerStyle={{ paddingBottom: bottomInset }}>
      <View style={styles.inner}>
        <PlatformTabs value={plat} onChange={setPlat} />

        <View style={styles.secHead}>
          <Kicker>排行榜</Kicker>
          <Text variant="meta" ink="inkFaint">
            每日更新
          </Text>
        </View>
        <View style={styles.boards} onLayout={at('boards')}>
          {sample.discover.leaderboards.map((b, i) => (
            <Pressable key={b.name} onPress={() => push({ kind: 'board', index: i })} style={styles.board} accessibilityLabel={b.name}>
              <ParallaxCover
                uri={coverUrl(`chart-${b.source}-${b.name}`)}
                seed={`chart-${b.source}-${b.name}`}
                scrollY={scrollY}
                viewportHeight={height}
                contentY={ys.boards ?? 0}
                style={StyleSheet.absoluteFill}
              />
              <View
                pointerEvents="none"
                style={[
                  StyleSheet.absoluteFill,
                  {
                    experimental_backgroundImage: `linear-gradient(180deg, rgba(8,8,9,0.38) 0%, rgba(8,8,9,0) 34%, rgba(8,8,9,0) 42%, ${photo.shade})`,
                  },
                ]}
              />
              <Text variant="number" ink="onPhotoMuted" style={styles.boardSrc}>
                {PLATFORMS.find(([k]) => k === b.source)?.[1]}
              </Text>
              <Text variant="song" ink="onPhoto" style={styles.boardName}>
                {b.name}
              </Text>
            </Pressable>
          ))}
        </View>

        <View style={styles.section} onLayout={at('masonry')}>
          <View style={styles.secHead}>
            <Kicker>歌单广场</Kicker>
            <Text variant="uiSmall" ink="inkMuted">
              最热 · 全部分类
            </Text>
          </View>
          <View style={styles.masonry}>
            {cols.map((col, c) => (
              <View key={c} style={styles.col}>
                {col.map((l, j) => (
                  <Pressable key={l.name} onPress={() => push({ kind: 'songlist', index: l.i })} accessibilityLabel={l.name}>
                    <ParallaxCover
                      uri={coverUrl(l.coverSeed)}
                      seed={l.coverSeed}
                      glyph={l.name}
                      glyphSize={120}
                      scrollY={scrollY}
                      viewportHeight={height}
                      contentY={(ys.masonry ?? 0) + j * 220}
                      style={{ aspectRatio: RATIOS[c + j * 2] ?? 1 }}
                    />
                    <View style={styles.cap}>
                      <Text variant="body" ink="inkStrong" numberOfLines={2} style={styles.capTitle}>
                        {l.name}
                      </Text>
                      <Text variant="meta" ink="inkFaint" numberOfLines={1}>
                        {l.playCount} 次播放 · {PLATFORMS.find(([k]) => k === l.source)?.[1]}
                      </Text>
                    </View>
                  </Pressable>
                ))}
              </View>
            ))}
          </View>
        </View>
      </View>
    </Animated.ScrollView>
  );
}

const styles = StyleSheet.create({
  inner: { paddingHorizontal: layout.pagePad, paddingTop: 6 },
  plat: { flexDirection: 'row', gap: 18, marginTop: space.s, marginBottom: 22 },
  platBtn: { paddingVertical: space.s, alignItems: 'center' },
  platInd: { position: 'absolute', bottom: 0, width: 12, height: 1.5, borderRadius: 1 },
  secHead: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'baseline', marginBottom: space.s },
  boards: { flexDirection: 'row', flexWrap: 'wrap', gap: layout.wall.columnGap },
  board: { width: '48%', flexGrow: 1, aspectRatio: 3 / 2, overflow: 'hidden', borderRadius: radius.none },
  boardSrc: { position: 'absolute', left: 10, top: 10 },
  boardName: { position: 'absolute', left: 10, bottom: 9 },
  section: { marginTop: space.xxxl },
  masonry: { flexDirection: 'row', gap: layout.wall.columnGap, alignItems: 'flex-start' },
  col: { flex: 1, gap: 22 },
  cap: { gap: 3, paddingTop: 10, paddingHorizontal: 1 },
  capTitle: { fontFamily: 'LXGWWenKaiScreen' },
});
