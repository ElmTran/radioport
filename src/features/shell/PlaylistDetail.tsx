/**
 * 歌单详情（S1 的二级页，也用于发现页的歌单和榜单）：
 * 顶部 420 高的大图渐变到背景，压上大号文楷标题；向上滚时顶栏淡入。
 *
 * 四种来源：本地歌单（SQLite）、最近播放、在线歌单和榜单（曲库 SDK，滚动到底加载下一页）。
 * 在线的可以"收藏"，存成本地歌单。
 *
 * 列表用 FlashList：歌单可以有上千首，全部渲染出来打开就要卡一下。
 */
import { FlashList, type FlashListRef } from '@shopify/flash-list';
import { use, useEffect, useMemo, useState } from 'react';
import { BackHandler, Keyboard, StyleSheet, TextInput, useWindowDimensions, View } from 'react-native';
import Animated, { interpolate, useAnimatedRef, useAnimatedStyle, useScrollOffset } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { HISTORY_LIMIT } from '@/core/data/library';
import { filterSongs } from '@/core/music/filter';
import type { SonglistInfo } from '@/core/sdk/types';
import type { MusicInfo, MusicInfoOnline } from '@/core/types/music';
import { platformName } from '@/features/common/PlatformTabs';
import { SongRow } from '@/features/common/SongRow';
import { SwipeRow } from '@/features/common/SwipeRow';
import { PagedStatus, Status } from '@/features/common/Status';
import { usePlayFromList } from '@/features/common/play';
import { openLibraryDialog } from '@/features/library/actions';
import { EMPTY_COVER_FROM, usePlaylistCover } from '@/features/library/util';
import { usePaged, type PagedHandle } from '@/store/async';
import { boardListId, intervalSeconds, isLove, saveOnlineList, SAVE_LIMIT, toggleLove, useHistory, useIsLoved, usePlaylists, usePlaylistSongs } from '@/store/library';
import { usePlayer } from '@/store/player';
import { sdk } from '@/store/services';
import { remember } from '@/store/songs';
import { GlassFill, Hairline, Icon, Kicker, ParallaxCover, PhotoFade, Pressable, RoundButton, Text, useGlassFrame } from '@/ui/components';
import { useTheme } from '@/ui/theme';
import { fontFamily, fontSize, hairline, icon, layout, radius, space } from '@/ui/tokens';

import { PushReadyContext } from './PushPage';
import { useShell, type Pushed } from './state';

export type DetailPage = Exclude<Pushed, { kind: 'sources' } | { kind: 'settings' } | { kind: 'cloud' }>;

type Model = {
  title: string;
  kicker: string;
  meta: string;
  /** 简介 */
  desc?: string | null;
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
  // 空歌单和歌单墙上一样，借最近播放的封面
  const recent = useHistory(page.kind === 'recent' ? HISTORY_LIMIT : EMPTY_COVER_FROM);
  const localCover = usePlaylistCover(localId ?? page.kind, (page.kind === 'recent' || !localSongs.length ? recent : localSongs).slice(0, 8));

  const key = page.kind === 'songlist' ? `songlist:${page.item.source}:${page.item.id}` : page.kind === 'board' ? `board:${page.source}:${page.board.bangid}` : null;
  // 歌单的详情（名字、封面、简介）。发现页已经带了大部分，用链接打开时全靠它
  const [detail, setDetail] = useState<{ key: string | null; info: SonglistInfo } | null>(null);
  const info = detail?.key === key ? detail.info : null;
  const paged = usePaged(
    key,
    async (n) => {
      if (page.kind === 'songlist') {
        const r = await sdk(page.item.source).songlist.getDetail(page.item.id, n);
        if (n === 1) setDetail({ key, info: r.info });
        return { ...r, list: remember(r.list) };
      }
      if (page.kind !== 'board') throw new Error('不是在线列表');
      const r = await sdk(page.source).leaderboard.getList(page.board.bangid, n);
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

  if (page.kind === 'recent') {
    return {
      title: '最近播放',
      kicker: '自动记录',
      meta: `${recent.length} 首 · 最多保留 ${HISTORY_LIMIT} 首`,
      cover: localCover,
      songs: recent,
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
    const title = info?.name || item.name;
    const playCount = info?.playCount || item.playCount;
    return {
      title,
      kicker: `${platformName(item.source)} · 歌单`,
      meta: [playCount ? `${playCount} 次播放` : null, total ? `${total} 首` : null, info?.author || item.author || null].filter(Boolean).join(' · '),
      desc: info?.desc || item.desc,
      cover: info?.img || item.img,
      songs: paged.items,
      paged,
      save: save(item.source, item.id, title),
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

function emptyText(page: DetailPage): string {
  if (page.kind === 'recent') return '还没有播放记录';
  if (page.kind === 'playlist' && isLove(page.id)) return '还没有喜欢的歌。点播放页右上角的心，或者在歌曲的「更多」里添加。';
  return '歌单里还没有歌';
}

export function PlaylistDetail({ page, bottomInset }: { page: DetailPage; bottomInset: number }) {
  const model = useDetail(page);
  const { height } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const { colors } = useTheme();
  const selectFrame = useGlassFrame({ radius: radius.panel });
  const pop = useShell((s) => s.pop);
  const openSheet = useShell((s) => s.openSheet);
  const playFromList = usePlayFromList();
  const markReady = use(PushReadyContext);
  const [saving, setSaving] = useState(false);
  // 直接从原生滚动视图读偏移：FlashList 自己要用 onScroll，worklet 处理器传不进去
  const listRef = useAnimatedRef<FlashListRef<MusicInfo>>();
  const scrollY = useScrollOffset(listRef as never);

  const barBg = useAnimatedStyle(() => ({ opacity: interpolate(scrollY.value, [200, 300], [0, 1], 'clamp') }));
  const barTitle = useAnimatedStyle(() => ({ opacity: interpolate(scrollY.value, [260, 320], [0, 1], 'clamp') }));

  const { songs, paged, localId } = model;
  const save = model.save;

  // 列表内搜索：本地的列表才有，在线的只加载了一部分，搜不全。null 表示没打开
  const [query, setQuery] = useState<string | null>(null);
  const rows = useMemo(() => (query === null ? songs : filterSongs(songs, query)), [songs, query]);
  // 多选：null 表示不在多选状态
  const [picked, setPicked] = useState<ReadonlySet<string> | null>(null);
  const selecting = picked !== null;
  const searching = query !== null;
  const pickedSongs = picked ? rows.filter((s) => picked.has(s.id)) : [];
  const togglePicked = (id: string) =>
    setPicked((p) => {
      const next = new Set(p);
      if (!next.delete(id)) next.add(id);
      return next;
    });

  // 返回键先退出多选和搜索
  useEffect(() => {
    if (!selecting && !searching) return;
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      if (selecting) setPicked(null);
      else setQuery(null);
      return true;
    });
    return () => sub.remove();
  }, [selecting, searching]);

  const onSave = save
    ? () => {
        if (saving) return;
        setSaving(true);
        void save().finally(() => setSaving(false));
      }
    : undefined;

  return (
    <View style={styles.fill}>
      <FlashList
        ref={listRef}
        data={rows}
        extraData={picked}
        keyExtractor={(s) => s.id}
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="on-drag"
        renderItem={({ item, index }) => (
          <DetailRow
            song={item}
            last={index === rows.length - 1}
            checked={picked ? picked.has(item.id) : undefined}
            onRemove={
              page.kind === 'playlist' || page.kind === 'recent'
                ? () => openLibraryDialog({ kind: 'remove-songs', playlistId: localId ?? null, songIds: [item.id], name: item.name })
                : undefined
            }
            onPress={() => {
              if (selecting) {
                togglePicked(item.id);
                return;
              }
              // 搜索时键盘会挡住 mini 条，点歌就是搜完了
              Keyboard.dismiss();
              playFromList(rows, index, model.title);
            }}
            onMore={() => openSheet({ kind: 'song', songId: item.id, playlistId: localId })}
          />
        )}
        // 第一屏画好再让推入页滑入
        onLoad={markReady}
        onEndReached={() => paged?.loadMore()}
        onEndReachedThreshold={1}
        contentContainerStyle={{ paddingBottom: bottomInset }}
        ListHeaderComponent={
          <>
            <View>
              <ParallaxCover
                uri={model.cover}
                seed={model.title}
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
              {model.desc ? (
                <Text variant="uiSmall" ink="inkMuted" numberOfLines={3} style={styles.desc}>
                  {model.desc}
                </Text>
              ) : null}
              <View style={styles.actions}>
                <Pressable
                  onPress={() => songs.length && playFromList(songs, 0, model.title)}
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
                {localId && songs.length ? (
                  <Pressable
                    onPress={() => setPicked(selecting ? null : new Set())}
                    style={[styles.pill, styles.ghost, { borderColor: selecting ? colors.accent : colors.hairStrong }]}
                    accessibilityRole="button"
                    accessibilityState={{ selected: selecting }}
                  >
                    <Text variant="ui" ink={selecting ? 'accent' : 'inkMuted'}>
                      多选
                    </Text>
                  </Pressable>
                ) : null}
                {!paged && songs.length ? (
                  <Pressable
                    onPress={() => setQuery(searching ? null : '')}
                    style={[styles.pill, styles.square, { borderColor: searching ? colors.accent : colors.hairStrong }]}
                    accessibilityRole="button"
                    accessibilityLabel="在列表里搜索"
                    accessibilityState={{ selected: searching }}
                  >
                    <Icon name="search" size={icon.small} ink={searching ? 'accent' : 'inkMuted'} />
                  </Pressable>
                ) : null}
              </View>
              {searching ? (
                <View style={[styles.search, { borderBottomColor: colors.hairStrong }]}>
                  <TextInput
                    value={query}
                    onChangeText={setQuery}
                    autoFocus
                    autoCorrect={false}
                    placeholder="搜索歌名、歌手、专辑"
                    placeholderTextColor={colors.inkFaint}
                    selectionColor={colors.accent}
                    returnKeyType="search"
                    style={[styles.searchInput, { color: colors.inkStrong }]}
                  />
                  <Text variant="meta" ink="inkFaint">
                    {rows.length} 首
                  </Text>
                </View>
              ) : null}
            </View>
          </>
        }
        ListFooterComponent={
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
              <Status text={emptyText(page)} />
            ) : !rows.length ? (
              <Status text="没有找到" />
            ) : null}
          </View>
        }
      />

      <View style={[styles.bar, { height: insets.top + layout.headerHeight, paddingTop: insets.top }]} pointerEvents="box-none">
        <Animated.View style={[StyleSheet.absoluteFill, { backgroundColor: colors.bg }, barBg]}>
          <Hairline style={styles.barLine} />
        </Animated.View>
        <RoundButton icon="left" onPress={pop} label="返回" />
        <Animated.View style={[styles.flex, barTitle]} pointerEvents="none">
          <Text variant="song" ink="inkStrong" numberOfLines={1}>
            {model.title}
          </Text>
        </Animated.View>
        {localId && !isLove(localId) ? (
          <RoundButton icon="more" onPress={() => openSheet({ kind: 'playlist', id: localId })} label="歌单操作" />
        ) : null}
      </View>

      {picked && localId ? (
        <View style={[styles.selectBar, selectFrame, { bottom: insets.bottom + layout.mini.bottom + layout.mini.height + space.s }]}>
          <GlassFill radius={radius.panel} mode="flat" />
          <Text variant="meta" ink="inkFaint">
            已选 {pickedSongs.length} 首
          </Text>
          <View style={styles.selectActions}>
            <SelectAction label={pickedSongs.length === rows.length ? '全不选' : '全选'} onPress={() => setPicked(pickedSongs.length === rows.length ? new Set() : new Set(rows.map((s) => s.id)))} />
            <SelectAction label="添加到" disabled={!pickedSongs.length} onPress={() => openSheet({ kind: 'pick', songs: pickedSongs, onDone: () => setPicked(null) })} />
            <SelectAction label="移动到" disabled={!pickedSongs.length} onPress={() => openSheet({ kind: 'pick', songs: pickedSongs, moveFrom: localId, onDone: () => setPicked(null) })} />
            <SelectAction
              label="移除"
              disabled={!pickedSongs.length}
              onPress={() => openLibraryDialog({ kind: 'remove-songs', playlistId: localId, songIds: pickedSongs.map((s) => s.id), onDone: () => setPicked(null) })}
            />
            <SelectAction label="完成" strong onPress={() => setPicked(null)} />
          </View>
        </View>
      ) : null}
    </View>
  );
}

/** 歌单详情里的一行：可以左滑喜欢、右滑移除（多选时不滑） */
function DetailRow({ onRemove, ...row }: Parameters<typeof SongRow>[0] & { onRemove?: () => void }) {
  const { song } = row;
  const loved = useIsLoved(song.id);
  const like = () => {
    const on = toggleLove(song);
    usePlayer.getState().showToast(on ? '已添加到我喜欢' : '已取消喜欢', song.name);
  };
  return (
    <SwipeRow loved={loved} onLike={like} onRemove={onRemove} enabled={row.checked === undefined}>
      <SongRow {...row} />
    </SwipeRow>
  );
}

function SelectAction({ label, disabled, strong, onPress }: { label: string; disabled?: boolean; strong?: boolean; onPress: () => void }) {
  return (
    <Pressable onPress={onPress} disabled={disabled} style={styles.selectAction} accessibilityRole="button" accessibilityState={{ disabled: !!disabled }}>
      <Text variant="ui" ink={disabled ? 'inkFaint' : strong ? 'inkStrong' : 'inkMuted'}>
        {label}
      </Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  flex: { flex: 1 },
  head: { marginTop: -132, paddingHorizontal: layout.pagePad, paddingBottom: 10, gap: 6 },
  desc: { marginTop: space.xs },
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
  square: { width: 38, paddingLeft: 0, paddingRight: 0, justifyContent: 'center' },
  search: { flexDirection: 'row', alignItems: 'center', gap: space.m, marginTop: space.m, borderBottomWidth: hairline },
  searchInput: { flex: 1, fontFamily: fontFamily.zh, fontSize: fontSize.body, paddingVertical: space.s, paddingHorizontal: 0 },
  selectBar: {
    position: 'absolute',
    left: layout.mini.inset,
    right: layout.mini.inset,
    paddingHorizontal: space.m,
    paddingTop: space.s,
  },
  selectActions: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  selectAction: { minHeight: 44, minWidth: 44, alignItems: 'center', justifyContent: 'center' },
  disabled: { opacity: 0.4 },
  status: { paddingHorizontal: layout.pagePad },
  bar: { position: 'absolute', left: 0, right: 0, top: 0, flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 14 },
  barLine: { position: 'absolute', left: 0, right: 0, bottom: 0 },
});
