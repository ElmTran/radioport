/**
 * 歌单详情（S1 的二级页，也用于发现页的歌单和榜单）：
 * 顶部 420 高的大图渐变到背景，压上大号文楷标题；向上滚时顶栏淡入。
 */
import { StyleSheet, useWindowDimensions, View } from 'react-native';
import Animated, { interpolate, useAnimatedScrollHandler, useAnimatedStyle, useSharedValue } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { SongRow } from '@/features/common/SongRow';
import { playlistCoverSeed, totalMinutes } from '@/features/library/util';
import { usePlayer } from '@/store/player';
import { coverUrl, sample, songById } from '@/store/sample';
import { Hairline, Icon, Kicker, ParallaxCover, PhotoFade, Pressable, Text } from '@/ui/components';
import { useTheme } from '@/ui/theme';
import { layout, radius, space } from '@/ui/tokens';

import { useShell, type Pushed } from './state';

const SOURCE_NAME: Record<string, string> = { kw: '酷我', kg: '酷狗', tx: 'QQ音乐', wy: '网易云', mg: '咪咕' };

export type DetailModel = {
  title: string;
  kicker: string;
  meta: string;
  seed: string;
  songIds: string[];
  canSave: boolean;
};

export function detailFor(p: Pushed): DetailModel | null {
  if (p.kind === 'playlist') {
    const pl = sample.playlists.find((x) => x.id === p.id);
    if (!pl) return null;
    return {
      title: pl.name,
      kicker: '歌单',
      meta: `${pl.songIds.length} 首 · ${totalMinutes(pl.songIds)} 分钟`,
      seed: playlistCoverSeed(pl),
      songIds: pl.songIds,
      canSave: false,
    };
  }
  if (p.kind === 'songlist') {
    const sl = sample.discover.songlists[p.index];
    if (!sl) return null;
    const ids = pick(sl.coverSeed, 8);
    return {
      title: sl.name,
      kicker: `${SOURCE_NAME[sl.source] ?? sl.source} · 歌单`,
      meta: `${sl.playCount} 次播放 · ${ids.length} 首`,
      seed: sl.coverSeed,
      songIds: ids,
      canSave: true,
    };
  }
  if (p.kind === 'board') {
    const b = sample.discover.leaderboards[p.index];
    if (!b) return null;
    const ids = pick(b.name, 10);
    return {
      title: b.name,
      kicker: `${SOURCE_NAME[b.source] ?? b.source} · 排行榜`,
      meta: `每日更新 · ${ids.length} 首`,
      seed: `chart-${b.source}-${b.name}`,
      songIds: ids,
      canSave: true,
    };
  }
  return null;
}

/** 假数据里没有在线歌单的歌曲，按名字稳定地挑几首 */
function pick(seed: string, n: number): string[] {
  let h = 0;
  for (const c of seed) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  const all = sample.songs.map((s) => s.id);
  const out: string[] = [];
  while (out.length < Math.min(n, all.length)) {
    const id = all[h % all.length] as string;
    if (!out.includes(id)) out.push(id);
    h = (h * 1103515245 + 12345) >>> 0;
  }
  return out;
}

export function PlaylistDetail({ model, bottomInset }: { model: DetailModel; bottomInset: number }) {
  const { height } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const { colors } = useTheme();
  const pop = useShell((s) => s.pop);
  const openSheet = useShell((s) => s.openSheet);
  const playList = usePlayer((s) => s.playList);
  const showToast = usePlayer((s) => s.showToast);
  const scrollY = useSharedValue(0);
  const onScroll = useAnimatedScrollHandler((e) => {
    scrollY.set(e.contentOffset.y);
  });

  const barBg = useAnimatedStyle(() => ({ opacity: interpolate(scrollY.value, [200, 300], [0, 1], 'clamp') }));
  const barTitle = useAnimatedStyle(() => ({ opacity: interpolate(scrollY.value, [260, 320], [0, 1], 'clamp') }));

  const songs = model.songIds.map(songById);

  return (
    <View style={styles.fill}>
      <Animated.ScrollView onScroll={onScroll} scrollEventThrottle={16} contentContainerStyle={{ paddingBottom: bottomInset }}>
        <View>
          <ParallaxCover
            uri={coverUrl(model.seed)}
            seed={model.seed}
            glyph={model.title}
            glyphSize={300}
            scrollY={scrollY}
            viewportHeight={height}
            contentY={0}
            style={{ height: layout.detailHero }}
          />
          <PhotoFade edge="top" height={120} />
          <PhotoFade edge="bottom" height={layout.detailHero * 0.62} />
        </View>
        <View style={styles.head}>
          <Kicker>{model.kicker}</Kicker>
          <Text variant="detailTitle" ink="inkStrong">
            {model.title}
          </Text>
          <Text variant="meta" ink="inkFaint">
            {model.meta}
          </Text>
          <View style={styles.actions}>
            <Pressable
              onPress={() => playList(model.songIds, 0, model.title)}
              style={[styles.pill, { borderColor: colors.hairStrong }]}
            >
              <Icon name="play" size={15} />
              <Text variant="ui" ink="inkStrong">
                播放全部
              </Text>
            </Pressable>
            {model.canSave ? (
              <Pressable onPress={() => showToast('已收藏到我的音乐')} style={[styles.pill, styles.ghost, { borderColor: colors.hairStrong }]}>
                <Text variant="ui" ink="inkMuted">
                  收藏
                </Text>
              </Pressable>
            ) : null}
          </View>
        </View>
        <View style={styles.list}>
          {songs.map((s, i) => (
            <SongRow
              key={s.id}
              song={s}
              last={i === songs.length - 1}
              onPress={() => playList(model.songIds, i, model.title)}
              onMore={() => openSheet({ kind: 'song', songId: s.id })}
            />
          ))}
        </View>
      </Animated.ScrollView>

      <View style={[styles.bar, { height: insets.top + layout.headerHeight, paddingTop: insets.top }]} pointerEvents="box-none">
        <Animated.View style={[StyleSheet.absoluteFill, { backgroundColor: colors.bg }, barBg]}>
          <Hairline style={styles.barLine} />
        </Animated.View>
        <Pressable onPress={pop} style={[styles.round, { backgroundColor: colors.floating }]} accessibilityLabel="返回">
          <Icon name="left" size={20} />
        </Pressable>
        <Animated.View style={barTitle} pointerEvents="none">
          <Text variant="song" ink="inkStrong" numberOfLines={1}>
            {model.title}
          </Text>
        </Animated.View>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  head: { marginTop: -132, paddingHorizontal: layout.pagePad, paddingBottom: 10, gap: 6 },
  actions: { flexDirection: 'row', gap: 10, marginTop: 14 },
  pill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.s,
    height: 38,
    paddingLeft: 13,
    paddingRight: space.l,
    borderWidth: 1,
    borderRadius: radius.pill,
  },
  ghost: { paddingLeft: space.l },
  list: { marginTop: 6 },
  bar: { position: 'absolute', left: 0, right: 0, top: 0, flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 14 },
  barLine: { position: 'absolute', left: 0, right: 0, bottom: 0 },
  round: { width: 40, height: 40, borderRadius: radius.pill, alignItems: 'center', justifyContent: 'center' },
});
