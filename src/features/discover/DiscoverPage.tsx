/**
 * S3 发现：平台切换、排行榜两列 3:2 卡片、歌单广场两列瀑布流（滚动到底加载下一页）。
 * 榜单没有封面图，用榜单名生成的渐变（Cover 的兜底）。
 */
import { useEffect, useRef, useState } from 'react';
import { StyleSheet, useWindowDimensions, View } from 'react-native';
import Animated, { useAnimatedScrollHandler, useSharedValue, type SharedValue } from 'react-native-reanimated';
import { scheduleOnRN } from 'react-native-worklets';

import type { Board, SonglistItem, SonglistTag } from '@/core/sdk/types';
import type { OnlineSource } from '@/core/types/music';
import { platformName, PlatformTabs } from '@/features/common/PlatformTabs';
import { PagedStatus, Status } from '@/features/common/Status';
import { openLibraryDialog } from '@/features/library/actions';
import { TAB_DISCOVER, useShell } from '@/features/shell/state';
import { useAsync, usePaged } from '@/store/async';
import { useBoardCover } from '@/store/board-covers';
import { sdk } from '@/store/services';
import { Icon, Kicker, ParallaxCover, Pressable, Text } from '@/ui/components';
import { useTheme } from '@/ui/theme';
import { icon, layout, photo, radius, space } from '@/ui/tokens';

const RATIOS = [1, 4 / 5, 5 / 4, 1, 3 / 4, 1];
/** 榜单默认只露出前几个，其余点"全部"展开 */
const BOARDS_SHOWN = 6;
const BOARD_ASPECT = 3 / 2;

export function DiscoverPage({ bottomInset }: { bottomInset: number }) {
  const { width, height } = useWindowDimensions();
  // 榜单卡片两列，宽高直接按屏幕算：百分比宽度 + flexGrow + aspectRatio 在折行容器里算不对，真机上卡片画不出来
  const boardW = (width - layout.pagePad * 2 - layout.wall.columnGap) / 2;
  const boardSize = { width: boardW, height: boardW / BOARD_ASPECT };
  const [plat, setPlat] = useState<OnlineSource>('wy');
  const [allBoards, setAllBoards] = useState(false);
  const [sortIndex, setSortIndex] = useState(0);
  const [tag, setTag] = useState<SonglistTag | null>(null);
  const push = useShell((s) => s.push);
  const openSheet = useShell((s) => s.openSheet);
  const visited = useShell((s) => s.visited.includes(TAB_DISCOVER));
  const scrollY = useSharedValue(0);
  const [ys, setYs] = useState<Record<string, number>>({});
  const at = (key: string) => (e: { nativeEvent: { layout: { y: number } } }) => {
    const y = e.nativeEvent.layout.y;
    setYs((m) => (m[key] === y ? m : { ...m, [key]: y }));
  };

  const provider = sdk(plat);
  const sorts = provider.songlist.sorts;
  const sort = sorts[sortIndex % Math.max(sorts.length, 1)];

  const boards = useAsync(visited ? `boards:${plat}` : null, () => provider.leaderboard.getBoards(), { cache: true });
  const lists = usePaged(
    visited && sort ? `songlists:${plat}:${sort.id}:${tag?.id ?? ''}` : null,
    (page) => provider.songlist.getList(sort?.id ?? '', tag?.id ?? null, page),
    (l) => l.id,
  );

  // 滚动到离底部不到一屏时加载下一页。只在"进入底部区域"那一刻通知 JS，不是每帧都通知
  const loadMoreRef = useRef(lists.loadMore);
  useEffect(() => {
    loadMoreRef.current = lists.loadMore;
  });
  const nearEnd = useSharedValue(false);
  const onScroll = useAnimatedScrollHandler((e) => {
    scrollY.set(e.contentOffset.y);
    const near = e.contentOffset.y + e.layoutMeasurement.height * 2 >= e.contentSize.height;
    if (near && !nearEnd.value) scheduleOnRN(() => loadMoreRef.current());
    nearEnd.set(near);
  });

  const cols: SonglistItem[][] = [[], []];
  lists.items.forEach((l, i) => cols[i % 2]?.push(l));
  const shownBoards = allBoards ? (boards.data ?? []) : (boards.data ?? []).slice(0, BOARDS_SHOWN);

  return (
    <Animated.ScrollView onScroll={onScroll} scrollEventThrottle={16} contentContainerStyle={{ paddingBottom: bottomInset }}>
      <View style={styles.inner}>
        <PlatformTabs
          value={plat}
          onChange={(p) => {
            setPlat(p);
            setSortIndex(0);
            setTag(null);
            setAllBoards(false);
          }}
        />

        <View style={styles.secHead}>
          <Kicker>排行榜</Kicker>
          {(boards.data?.length ?? 0) > BOARDS_SHOWN ? (
            <Pressable onPress={() => setAllBoards((v) => !v)}>
              <Text variant="uiSmall" ink="inkMuted">
                {allBoards ? '收起' : `全部 ${boards.data?.length} 个`}
              </Text>
            </Pressable>
          ) : null}
        </View>
        {boards.loading ? (
          <Status text="正在加载排行榜" busy />
        ) : boards.error ? (
          <Status text={`排行榜加载失败：${boards.error}`} onRetry={boards.retry} />
        ) : (
          <View style={styles.boards} onLayout={at('boards')}>
            {shownBoards.map((b) => (
              <BoardCard
                key={b.id}
                source={plat}
                board={b}
                size={boardSize}
                onPress={() => push({ kind: 'board', source: plat, board: b })}
                scrollY={scrollY}
                viewportHeight={height}
                contentY={ys.boards ?? 0}
              />
            ))}
          </View>
        )}

        <View style={styles.section} onLayout={at('masonry')}>
          <View style={styles.secHead}>
            <Kicker>歌单广场</Kicker>
            <View style={styles.filters}>
              {sorts.length > 1 ? (
                <Pressable onPress={() => setSortIndex((i) => (i + 1) % sorts.length)} hitSlop={space.s} accessibilityRole="button" accessibilityLabel="切换排序">
                  <Text variant="uiSmall" ink="inkMuted">
                    {sort?.name}
                  </Text>
                </Pressable>
              ) : null}
              <Pressable
                onPress={() => openSheet({ kind: 'tags', source: plat, current: tag?.id ?? null, onPick: setTag })}
                hitSlop={space.s}
                accessibilityRole="button"
                accessibilityLabel="选择分类"
              >
                <Text variant="uiSmall" ink={tag ? 'accent' : 'inkMuted'} numberOfLines={1}>
                  {tag?.name ?? '全部分类'}
                </Text>
              </Pressable>
              <Pressable onPress={() => openLibraryDialog({ kind: 'open-list', fallback: plat })} hitSlop={space.s} accessibilityRole="button" accessibilityLabel="用链接打开歌单">
                <Icon name="link" size={icon.small} ink="inkMuted" />
              </Pressable>
            </View>
          </View>
          <View style={styles.masonry}>
            {cols.map((col, c) => (
              <View key={c} style={styles.col}>
                {col.map((l, j) => (
                  <Pressable key={l.id} onPress={() => push({ kind: 'songlist', item: l })} accessibilityLabel={l.name}>
                    <ParallaxCover
                      uri={l.img}
                      seed={l.name}
                      scrollY={scrollY}
                      viewportHeight={height}
                      contentY={(ys.masonry ?? 0) + j * 220}
                      style={{ aspectRatio: RATIOS[(c + j * 2) % RATIOS.length] ?? 1 }}
                      card
                    />
                    <View style={styles.cap}>
                      <Text variant="body" ink="inkStrong" numberOfLines={2} style={styles.capTitle}>
                        {l.name}
                      </Text>
                      <Text variant="meta" ink="inkFaint" numberOfLines={1}>
                        {[l.playCount ? `${l.playCount} 次播放` : null, l.author || null].filter(Boolean).join(' · ') || platformName(l.source)}
                      </Text>
                    </View>
                  </Pressable>
                ))}
              </View>
            ))}
          </View>
          <PagedStatus
            loading={lists.loading}
            error={lists.error}
            done={false}
            count={lists.items.length}
            onRetry={lists.retry}
            loadingText="正在加载歌单"
            emptyText="这个平台暂时没有歌单"
          />
        </View>
      </View>
    </Animated.ScrollView>
  );
}

/** 排行榜卡片：封面用榜首那首歌的封面（平台不给榜单图），取到之前是渐变 */
function BoardCard({
  source,
  board,
  size,
  onPress,
  ...parallax
}: {
  source: OnlineSource;
  board: Board;
  size: { width: number; height: number };
  onPress: () => void;
  scrollY: SharedValue<number>;
  viewportHeight: number;
  contentY: number;
}) {
  const cover = useBoardCover(source, board);
  const { colors } = useTheme();
  return (
    <Pressable onPress={onPress} style={[styles.board, { boxShadow: colors.shadowCard }, size]} accessibilityLabel={board.name}>
      <ParallaxCover uri={cover} seed={`${source}-${board.name}`} {...parallax} style={StyleSheet.absoluteFill} />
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
        {platformName(source)}
      </Text>
      <Text variant="song" ink="onPhoto" style={styles.boardName} numberOfLines={1}>
        {board.name}
      </Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  inner: { paddingHorizontal: layout.pagePad, paddingTop: 6 },
  secHead: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'baseline', marginBottom: space.s },
  filters: { flexDirection: 'row', alignItems: 'center', gap: space.l, flexShrink: 1 },
  boards: { flexDirection: 'row', flexWrap: 'wrap', gap: layout.wall.columnGap },
  board: { overflow: 'hidden', borderRadius: radius.card },
  boardSrc: { position: 'absolute', left: 10, top: 10 },
  boardName: { position: 'absolute', left: 10, right: 10, bottom: 9 },
  section: { marginTop: space.xxxl },
  masonry: { flexDirection: 'row', gap: layout.wall.columnGap, alignItems: 'flex-start' },
  col: { flex: 1, gap: 22 },
  cap: { gap: 3, paddingTop: 10, paddingHorizontal: 1 },
  capTitle: { fontFamily: 'LXGWWenKaiScreen' },
});
