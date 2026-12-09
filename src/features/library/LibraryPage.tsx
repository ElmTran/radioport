/**
 * S1 我的音乐：主歌单 4:3 大图 + 两列方图歌单墙，下面是最近播放。
 * 说明文字学博客相册：编号、名称、数量。数据来自 SQLite 歌单库。
 */
import { useState } from 'react';
import { StyleSheet, useWindowDimensions, View } from 'react-native';
import Animated, { useAnimatedScrollHandler, useSharedValue, type SharedValue } from 'react-native-reanimated';

import type { Playlist } from '@/core/data/library';
import { CardBack, FlipCover, flipCard, playFrom, unflipCards, useIsFlipped } from '@/features/common/FlipCard';
import { SongRow } from '@/features/common/SongRow';
import { usePlayFromList } from '@/features/common/play';
import { useShell } from '@/features/shell/state';
import { playlistSongs, useHistory, usePlaylists, usePlaylistSummary } from '@/store/library';
import { albumOf } from '@/store/songs';
import { Icon, Kicker, ParallaxCover, Pressable, Text, TiltPressable } from '@/ui/components';
import { icon, layout, space } from '@/ui/tokens';

import { openLibraryDialog } from './actions';
import { EMPTY_COVER_FROM, usePlaylistCover } from './util';

/** 首页只列最近播放的前几首，完整的列表点"全部"进去看 */
const RECENT_SHOWN = 10;

export function LibraryPage({ bottomInset }: { bottomInset: number }) {
  const { width, height } = useWindowDimensions();
  // 按屏幕算宽度：用 flexGrow 的话单数时最后一张会撑满整行
  const cellWidth = (width - layout.pagePad * 2 - layout.wall.columnGap) / 2;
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
  const openSheet = useShell((s) => s.openSheet);
  const playFromList = usePlayFromList();
  const playlists = usePlaylists();
  const recent = useHistory(RECENT_SHOWN);

  const [love, ...rest] = playlists;

  return (
    <Animated.ScrollView onScroll={onScroll} onScrollBeginDrag={unflipCards} scrollEventThrottle={16} contentContainerStyle={{ paddingBottom: bottomInset }}>
      <View style={styles.inner}>
        <View style={styles.top}>
          <Kicker>歌单</Kicker>
          <Pressable onPress={() => openLibraryDialog({ kind: 'create' })} hitSlop={space.m} accessibilityRole="button" accessibilityLabel="新建歌单">
            <Icon name="plus" size={icon.small} ink="inkMuted" />
          </Pressable>
        </View>

        {love ? (
          <View onLayout={at(love.id)}>
            <Tile
              playlist={love}
              hero
              scrollY={scrollY}
              viewportHeight={height}
              contentY={ys[love.id] ?? 0}
              onPress={() => push({ kind: 'playlist', id: love.id })}
            />
          </View>
        ) : null}

        {rest.length ? (
          <View style={styles.grid} onLayout={at('grid')}>
            {rest.map((p) => (
              <View key={p.id} style={{ width: cellWidth }} onLayout={at(p.id)}>
                <Tile
                  playlist={p}
                  scrollY={scrollY}
                  viewportHeight={height}
                  contentY={(ys.grid ?? 0) + (ys[p.id] ?? 0)}
                  onPress={() => push({ kind: 'playlist', id: p.id })}
                />
              </View>
            ))}
          </View>
        ) : null}

        {recent.length ? (
          <View style={styles.section}>
            <View style={styles.secHead}>
              <Kicker>最近播放</Kicker>
              <Pressable onPress={() => push({ kind: 'recent' })} hitSlop={space.m} accessibilityRole="button" accessibilityLabel="全部最近播放">
                <Text variant="uiSmall" ink="inkMuted">
                  全部
                </Text>
              </Pressable>
            </View>
            {recent.map((s, i) => {
              const album = albumOf(s);
              return (
                <SongRow
                  key={s.id}
                  song={s}
                  sub={album ? `${s.singer} · ${album}` : s.singer}
                  padded={false}
                  last={i === recent.length - 1}
                  onPress={() => playFromList(recent, i, '最近播放')}
                  onMore={() => openSheet({ kind: 'song', songId: s.id })}
                />
              );
            })}
          </View>
        ) : null}
      </View>
    </Animated.ScrollView>
  );
}

function Tile({
  playlist,
  hero,
  onPress,
  ...parallax
}: {
  playlist: Playlist;
  hero?: boolean;
  onPress: () => void;
  scrollY: SharedValue<number>;
  viewportHeight: number;
  contentY: number;
}) {
  const { cover, minutes } = usePlaylistSummary(playlist.id);
  // 空歌单没有歌可挑封面：用最近播放里的一首，比只有渐变好看
  const recent = useHistory(EMPTY_COVER_FROM);
  const uri = usePlaylistCover(playlist.id, cover.length ? cover : recent);
  const flipped = useIsFlipped(playlist.id);
  const meta = `${playlist.count} 首${minutes ? ` · ${minutes} 分钟` : ''}`;
  return (
    <TiltPressable
      onPress={flipped ? unflipCards : onPress}
      onLongPress={() => flipCard(playlist.id)}
      accessibilityLabel={playlist.name}
    >
      <FlipCover
        id={playlist.id}
        style={{ aspectRatio: hero ? layout.wall.heroAspect : 1 }}
        front={<ParallaxCover uri={uri} seed={playlist.name} style={StyleSheet.absoluteFill} card {...parallax} />}
        back={() => (
          <CardBack
            title={playlist.name}
            meta={meta}
            backdrop={uri}
            actions={[
              { icon: 'play', label: '播放', onPress: () => void playFrom(() => playlistSongs(playlist.id), playlist.name), disabled: !playlist.count },
              {
                icon: 'right',
                label: '打开',
                onPress: () => {
                  unflipCards();
                  onPress();
                },
              },
            ]}
          />
        )}
      />
      <View style={styles.cap}>
        <Text variant={hero ? 'hero' : 'song'} ink="inkStrong" numberOfLines={1}>
          {playlist.name}
        </Text>
        <Text variant="meta" ink="inkFaint" numberOfLines={1}>
          {meta}
        </Text>
      </View>
    </TiltPressable>
  );
}

const styles = StyleSheet.create({
  inner: { paddingHorizontal: layout.pagePad, paddingTop: space.xs },
  top: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginTop: space.xs, marginBottom: space.m },
  grid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    columnGap: layout.wall.columnGap,
    rowGap: layout.wall.rowGap,
    marginTop: space.xl,
  },
  cap: { gap: space.xxs, paddingTop: space.s, paddingHorizontal: space.hair },
  section: { marginTop: space.xl },
  secHead: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'baseline', marginBottom: space.xs },
});
