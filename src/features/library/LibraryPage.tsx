/**
 * S1 我的音乐：主歌单 4:3 大图 + 两列方图歌单墙，下面是最近播放。
 * 说明文字学博客相册：编号、名称、数量。
 */
import { useState } from 'react';
import { StyleSheet, useWindowDimensions, View } from 'react-native';
import Animated, { useAnimatedScrollHandler, useSharedValue } from 'react-native-reanimated';

import { SongRow } from '@/features/common/SongRow';
import { useShell } from '@/features/shell/state';
import { usePlayer } from '@/store/player';
import { coverUrl, sample, songById, type SamplePlaylist } from '@/store/sample';
import { Kicker, ParallaxCover, Pressable, Text } from '@/ui/components';
import { layout, space } from '@/ui/tokens';

import { playlistCoverSeed, totalMinutes } from './util';

const RECENT = ['kw_1009', 'wy_1008', 'tx_1005', 'kg_1012'];

export function LibraryPage({ bottomInset }: { bottomInset: number }) {
  const { height } = useWindowDimensions();
  const scrollY = useSharedValue(0);
  const onScroll = useAnimatedScrollHandler((e) => {
    scrollY.value = e.contentOffset.y;
  });
  const [ys, setYs] = useState<Record<string, number>>({});
  const at = (key: string) => (e: { nativeEvent: { layout: { y: number } } }) => {
    const y = e.nativeEvent.layout.y;
    setYs((m) => (m[key] === y ? m : { ...m, [key]: y }));
  };
  const push = useShell((s) => s.push);
  const playList = usePlayer((s) => s.playList);

  const [love, ...rest] = sample.playlists;
  const count = sample.playlists.reduce((t, p) => t + p.songIds.length, 0);
  const recent = RECENT.map(songById);

  return (
    <Animated.ScrollView onScroll={onScroll} scrollEventThrottle={16} contentContainerStyle={{ paddingBottom: bottomInset }}>
      <View style={styles.inner}>
        <View style={styles.top}>
          <Kicker>歌单 · {sample.playlists.length}</Kicker>
          <Text variant="meta" ink="inkFaint">
            {count} 首
          </Text>
        </View>

        {love ? (
          <View onLayout={at(love.id)}>
            <Tile
              playlist={love}
              no={1}
              hero
              scrollY={scrollY}
              viewportHeight={height}
              contentY={ys[love.id] ?? 0}
              onPress={() => push({ kind: 'playlist', id: love.id })}
            />
          </View>
        ) : null}

        <View style={styles.grid} onLayout={at('grid')}>
          {rest.map((p, i) => (
            <View key={p.id} style={styles.cell} onLayout={at(p.id)}>
              <Tile
                playlist={p}
                no={i + 2}
                scrollY={scrollY}
                viewportHeight={height}
                contentY={(ys.grid ?? 0) + (ys[p.id] ?? 0)}
                onPress={() => push({ kind: 'playlist', id: p.id })}
              />
            </View>
          ))}
        </View>

        <View style={styles.section}>
          <View style={styles.secHead}>
            <Kicker>最近播放</Kicker>
            <Text variant="meta" ink="inkFaint">
              500 首以内
            </Text>
          </View>
          {recent.map((s, i) => (
            <SongRow
              key={s.id}
              song={s}
              sub={`${s.singer} · ${s.album}`}
              padded={false}
              last={i === recent.length - 1}
              onPress={() => playList(RECENT, i, '最近播放')}
            />
          ))}
        </View>
      </View>
    </Animated.ScrollView>
  );
}

function Tile({
  playlist,
  no,
  hero,
  onPress,
  ...parallax
}: {
  playlist: SamplePlaylist;
  no: number;
  hero?: boolean;
  onPress: () => void;
  scrollY: import('react-native-reanimated').SharedValue<number>;
  viewportHeight: number;
  contentY: number;
}) {
  const seed = playlistCoverSeed(playlist);
  return (
    <Pressable onPress={onPress} accessibilityLabel={playlist.name}>
      <ParallaxCover
        uri={coverUrl(seed)}
        seed={seed}
        glyph={playlist.name}
        glyphSize={hero ? 180 : 120}
        style={{ aspectRatio: hero ? layout.wall.heroAspect : 1 }}
        {...parallax}
      />
      <View style={styles.cap}>
        <Text variant="number" ink="inkFaint">
          No. {String(no).padStart(2, '0')}
        </Text>
        <Text variant={hero ? 'hero' : 'song'} ink="inkStrong" numberOfLines={1}>
          {playlist.name}
        </Text>
        <Text variant="meta" ink="inkFaint" numberOfLines={1}>
          {playlist.songIds.length} 首 · {totalMinutes(playlist.songIds)} 分钟
        </Text>
      </View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  inner: { paddingHorizontal: layout.pagePad, paddingTop: 6 },
  top: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'baseline', marginTop: 10, marginBottom: 14 },
  grid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    columnGap: layout.wall.columnGap,
    rowGap: layout.wall.rowGap,
    marginTop: 30,
  },
  cell: { width: '48%', flexGrow: 1 },
  cap: { gap: 3, paddingTop: 10, paddingHorizontal: 1 },
  section: { marginTop: space.xxxl },
  secHead: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'baseline', marginBottom: space.s },
});
