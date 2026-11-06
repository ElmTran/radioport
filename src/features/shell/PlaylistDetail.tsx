/**
 * 歌单详情（S1 的二级页，也用于发现页的歌单和榜单）：
 * 顶部 420 高的大图渐变到背景，压上大号文楷标题；向上滚时顶栏淡入。
 *
 * 三种来源：本地歌单（SQLite）、在线歌单和榜单（曲库 SDK，滚动到底加载下一页）。
 * 在线的可以"收藏"，存成本地歌单（PRD F6）。
 */
import { useEffect, useRef, useState } from 'react';
import { StyleSheet, useWindowDimensions, View } from 'react-native';
import Animated, { interpolate, useAnimatedScrollHandler, useAnimatedStyle, useSharedValue } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { scheduleOnRN } from 'react-native-worklets';

import type { MusicInfo, MusicInfoOnline } from '@/core/types/music';
import { platformName } from '@/features/common/PlatformTabs';
import { SongRow } from '@/features/common/SongRow';
import { PagedStatus, Status } from '@/features/common/Status';
import { usePlaylistCover } from '@/features/library/util';
import { usePaged, type PagedHandle } from '@/store/async';
import { boardListId, intervalSeconds, isLove, saveOnlineList, SAVE_LIMIT, usePlaylists, usePlaylistSongs } from '@/store/library';
import { usePlayer } from '@/store/player';
import { sdk } from '@/store/services';
import { remember } from '@/store/songs';
import { Hairline, Icon, Kicker, ParallaxCover, PhotoFade, Pressable, Text } from '@/ui/components';
import { useTheme } from '@/ui/theme';
import { layout, radius, space } from '@/ui/tokens';

import { useShell, type Pushed } from './state';

export type DetailPage = Exclude<Pushed, { kind: 'sources' } | { kind: 'settings' }>;

type Model = {
  title: string;
  kicker: string;
  meta: string;
  cover: string | null;
  songs: MusicInfo[];
  /** 本地歌单的 id；面板里据此显示"从歌单移除" */
  localId?: string;
  /** 在线来源的分页状态 */
  paged?: PagedHandle<MusicInfoOnline>;
  save?: () => Promise<void>;
};

const minutesOf = (songs: MusicInfo[]) => Math.round(songs.reduce((t, s) => t + intervalSeconds(s.interval), 0) / 60);

function useDetail(page: DetailPage): Model {
  const showToast = usePlayer((s) => s.showToast);
  const localId = page.kind === 'playlist' ? page.id : null;
  const playlists = usePlaylists();
  const localSongs = usePlaylistSongs(localId);
  const localCover = usePlaylistCover(localId ?? '', localSongs.slice(0, 8));

  const key = page.kind === 'songlist' ? `songlist:${page.item.source}:${page.item.id}` : page.kind === 'board' ? `board:${page.source}:${page.board.bangid}` : null;
  const paged = usePaged(
    key,
    async (n) => {
      const r = page.kind === 'songlist' ? await sdk(page.item.source).songlist.getDetail(page.item.id, n) : page.kind === 'board' ? await sdk(page.source).leaderboard.getList(page.board.bangid, n) : null;
      if (!r) throw new Error('不是在线列表');
      return { ...r, list: remember(r.list) };
    },
    (m) => m.id,
  );

  if (page.kind === 'playlist') {
    const pl = playlists.find((p) => p.id === page.id);
    return {
      title: pl?.name ?? '歌单',
      kicker: pl?.source ? `${platformName(pl.source)} · 收藏的歌单` : '歌单',
      meta: `${localSongs.length} 首 · ${minutesOf(localSongs)} 分钟`,
      cover: localCover,
      songs: localSongs,
      localId: page.id,
    };
  }

  const save = (source: MusicInfoOnline['source'], listId: string, name: string) => async () => {
    try {
      const songs = await paged.loadAll(SAVE_LIMIT);
      const r = saveOnlineList(source, listId, name, songs);
      showToast(r === 'created' ? '已收藏到我的音乐' : '已重新拉取，歌单已更新', `「${name}」${songs.length} 首`);
    } catch (e) {
      showToast('收藏失败', e instanceof Error ? e.message : String(e));
    }
  };

  if (page.kind === 'songlist') {
    const { item } = page;
    const total = paged.total || item.total;
    return {
      title: item.name,
      kicker: `${platformName(item.source)} · 歌单`,
      meta: [item.playCount ? `${item.playCount} 次播放` : null, total ? `${total} 首` : null, item.author || null].filter(Boolean).join(' · '),
      cover: item.img,
      songs: paged.items,
      paged,
      save: save(item.source, item.id, item.name),
    };
  }

  const first = paged.items.find((s) => s.meta.picUrl);
  return {
    title: page.board.name,
    kicker: `${platformName(page.source)} · 排行榜`,
    meta: paged.total ? `${paged.total} 首` : '',
    cover: first?.meta.picUrl ?? null,
    songs: paged.items,
    paged,
    save: save(page.source, boardListId(page.board.bangid), `${platformName(page.source)}${page.board.name}`),
  };
}

export function PlaylistDetail({ page, bottomInset }: { page: DetailPage; bottomInset: number }) {
  const model = useDetail(page);
  const { height } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const { colors } = useTheme();
  const pop = useShell((s) => s.pop);
  const openSheet = useShell((s) => s.openSheet);
  const playList = usePlayer((s) => s.playList);
  const [saving, setSaving] = useState(false);
  const scrollY = useSharedValue(0);

  // 在线列表滚动到离底部不到一屏时加载下一页
  const loadMoreRef = useRef(model.paged?.loadMore);
  useEffect(() => {
    loadMoreRef.current = model.paged?.loadMore;
  });
  const nearEnd = useSharedValue(false);
  const onScroll = useAnimatedScrollHandler((e) => {
    scrollY.set(e.contentOffset.y);
    const near = e.contentOffset.y + e.layoutMeasurement.height * 2 >= e.contentSize.height;
    if (near && !nearEnd.value) scheduleOnRN(() => loadMoreRef.current?.());
    nearEnd.set(near);
  });

  const barBg = useAnimatedStyle(() => ({ opacity: interpolate(scrollY.value, [200, 300], [0, 1], 'clamp') }));
  const barTitle = useAnimatedStyle(() => ({ opacity: interpolate(scrollY.value, [260, 320], [0, 1], 'clamp') }));

  const { songs, paged } = model;
  const save = model.save;
  const onSave = save
    ? () => {
        if (saving) return;
        setSaving(true);
        void save().finally(() => setSaving(false));
      }
    : undefined;

  return (
    <View style={styles.fill}>
      <Animated.ScrollView onScroll={onScroll} scrollEventThrottle={16} contentContainerStyle={{ paddingBottom: bottomInset }}>
        <View>
          <ParallaxCover
            uri={model.cover}
            seed={model.title}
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
          <Text variant="detailTitle" ink="inkStrong" numberOfLines={3}>
            {model.title}
          </Text>
          {model.meta ? (
            <Text variant="meta" ink="inkFaint" numberOfLines={1}>
              {model.meta}
            </Text>
          ) : null}
          <View style={styles.actions}>
            <Pressable
              onPress={() => songs.length && playList(songs, 0, model.title)}
              style={[styles.pill, { borderColor: colors.hairStrong }, !songs.length && styles.disabled]}
              accessibilityState={{ disabled: !songs.length }}
            >
              <Icon name="play" size={15} />
              <Text variant="ui" ink="inkStrong">
                播放全部
              </Text>
            </Pressable>
            {onSave ? (
              <Pressable onPress={onSave} style={[styles.pill, styles.ghost, { borderColor: colors.hairStrong }]}>
                <Text variant="ui" ink="inkMuted">
                  {saving ? '正在收藏…' : '收藏'}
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
              onPress={() => playList(songs, i, model.title)}
              onMore={() => openSheet({ kind: 'song', songId: s.id, playlistId: model.localId })}
            />
          ))}
          <View style={styles.status}>
            {paged ? (
              <PagedStatus
                loading={paged.loading}
                error={paged.error}
                done={paged.done}
                count={paged.items.length}
                onRetry={paged.retry}
                loadingText="正在加载歌曲"
                emptyText="这个列表里没有歌"
              />
            ) : !songs.length ? (
              <Status text={model.localId && isLove(model.localId) ? '还没有喜欢的歌。点播放页右上角的心，或者在歌曲的「更多」里添加。' : '歌单里还没有歌'} />
            ) : null}
          </View>
        </View>
      </Animated.ScrollView>

      <View style={[styles.bar, { height: insets.top + layout.headerHeight, paddingTop: insets.top }]} pointerEvents="box-none">
        <Animated.View style={[StyleSheet.absoluteFill, { backgroundColor: colors.bg }, barBg]}>
          <Hairline style={styles.barLine} />
        </Animated.View>
        <Pressable onPress={pop} style={[styles.round, { backgroundColor: colors.floating }]} accessibilityLabel="返回">
          <Icon name="left" size={20} />
        </Pressable>
        <Animated.View style={[styles.flex, barTitle]} pointerEvents="none">
          <Text variant="song" ink="inkStrong" numberOfLines={1}>
            {model.title}
          </Text>
        </Animated.View>
        {model.localId && !isLove(model.localId) ? (
          <Pressable onPress={() => openSheet({ kind: 'playlist', id: model.localId as string })} style={[styles.round, { backgroundColor: colors.floating }]} accessibilityLabel="歌单操作">
            <Icon name="more" size={20} />
          </Pressable>
        ) : null}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  flex: { flex: 1 },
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
  disabled: { opacity: 0.4 },
  list: { marginTop: 6 },
  status: { paddingHorizontal: layout.pagePad },
  bar: { position: 'absolute', left: 0, right: 0, top: 0, flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 14 },
  barLine: { position: 'absolute', left: 0, right: 0, bottom: 0 },
  round: { width: 40, height: 40, borderRadius: radius.pill, alignItems: 'center', justifyContent: 'center' },
});
