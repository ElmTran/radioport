/**
 * S3 发现：平台切换、排行榜两列 3:2 卡片、歌单广场两列瀑布流（滚动到底加载下一页）。
 * 榜单没有封面图，用榜单名生成的渐变（Cover 的兜底）。
 *
 * 整页是一个 FlashList（瀑布流），平台切换和排行榜放在列表头里。歌单广场能一直往下加载，
 * 以前用 ScrollView 把加载过的卡片全画出来，每张卡片每帧还要算视差，滑得越深越卡（真机上到了 57ms 一帧）。
 * 现在只画屏幕附近的卡片；瀑布流的卡片不再做视差（它们在列表里的位置不固定），排行榜还有。
 */
import { FlashList, type FlashListRef } from '@shopify/flash-list';
import { useState } from 'react';
import { StyleSheet, useWindowDimensions, View } from 'react-native';
import { useAnimatedRef, useScrollOffset, type SharedValue } from 'react-native-reanimated';

import type { Board, SonglistItem, SonglistTag } from '@/core/sdk/types';
import type { OnlineSource } from '@/core/types/music';
import { CardBack, FlipCover, flipCard, playFrom, unflipCards, useIsFlipped } from '@/features/common/FlipCard';
import { platformName, PlatformTabs } from '@/features/common/PlatformTabs';
import { PagedStatus, Status } from '@/features/common/Status';
import { openLibraryDialog } from '@/features/library/actions';
import { TAB_DISCOVER, useShell } from '@/features/shell/state';
import { useAsync, usePaged } from '@/store/async';
import { useBoardCover } from '@/store/board-covers';
import { sdk } from '@/store/services';
import { remember } from '@/store/songs';
import { Cover, Icon, Kicker, ParallaxCover, Pressable, Text, TiltPressable } from '@/ui/components';
import { useTheme } from '@/ui/theme';
import { icon, layout, photo, radius, space } from '@/ui/tokens';

const RATIOS = [1, 4 / 5, 5 / 4, 1, 3 / 4, 1];
/** 瀑布流两列之间的间距一半：每个格子左右各留这么多 */
const HALF_GAP = layout.wall.columnGap / 2;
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
  // 直接从原生滚动视图读偏移（和歌单详情一样）：FlashList 自己要用 onScroll
  const listRef = useAnimatedRef<FlashListRef<SonglistItem>>();
  const scrollY = useScrollOffset(listRef as never);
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

  const shownBoards = allBoards ? (boards.data ?? []) : (boards.data ?? []).slice(0, BOARDS_SHOWN);

  const header = (
    <View style={styles.inner}>
      <PlatformTabs
        value={plat}
        onChange={(p) => {
          unflipCards();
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

      <View style={[styles.section, styles.secHead]}>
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
    </View>
  );

  return (
    <FlashList
      ref={listRef}
      data={lists.items}
      masonry
      numColumns={2}
      keyExtractor={(l) => l.id}
      renderItem={({ item, index }) => (
        <View style={styles.cell}>
          <SonglistTile item={item} ratio={RATIOS[index % RATIOS.length] ?? 1} onPress={() => push({ kind: 'songlist', item })} />
        </View>
      )}
      ListHeaderComponent={header}
      ListFooterComponent={
        <View style={styles.footer}>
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
      }
      onEndReached={() => lists.loadMore()}
      onEndReachedThreshold={1}
      onScrollBeginDrag={unflipCards}
      contentContainerStyle={{ paddingHorizontal: layout.pagePad - HALF_GAP, paddingBottom: bottomInset }}
    />
  );
}

/** 歌单广场的一张：按住倾斜，长按翻到背面看简介、直接播放 */
function SonglistTile({
  item,
  ratio,
  onPress,
}: {
  item: SonglistItem;
  ratio: number;
  onPress: () => void;
}) {
  const { colors } = useTheme();
  const id = `songlist:${item.source}:${item.id}`;
  const flipped = useIsFlipped(id);
  const meta = [item.playCount ? `${item.playCount} 次播放` : null, item.author || null].filter(Boolean).join(' · ') || platformName(item.source);
  const open = () => {
    unflipCards();
    onPress();
  };
  return (
    <TiltPressable onPress={flipped ? unflipCards : onPress} onLongPress={() => flipCard(id)} accessibilityLabel={item.name}>
      {/* key：列表复用这个格子给另一张歌单时，翻面状态不能带过去 */}
      <FlipCover
        key={id}
        id={id}
        style={{ aspectRatio: ratio }}
        front={
          <View style={[StyleSheet.absoluteFill, styles.tile, { backgroundColor: colors.surface, boxShadow: colors.shadowCard }]}>
            <Cover uri={item.img} seed={item.name} style={StyleSheet.absoluteFill} />
          </View>
        }
        back={() => (
          <CardBack
            title={item.name}
            meta={meta}
            desc={item.desc}
            backdrop={item.img}
            actions={[
              { icon: 'play', label: '播放', onPress: () => void playFrom(async () => remember((await sdk(item.source).songlist.getDetail(item.id, 1)).list), item.name) },
              { icon: 'right', label: '打开', onPress: open },
            ]}
          />
        )}
      />
      <View style={styles.cap}>
        <Text variant="body" ink="inkStrong" numberOfLines={2} style={styles.capTitle}>
          {item.name}
        </Text>
        <Text variant="meta" ink="inkFaint" numberOfLines={1}>
          {meta}
        </Text>
      </View>
    </TiltPressable>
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
  const id = `board:${source}:${board.bangid}`;
  const flipped = useIsFlipped(id);
  const name = `${platformName(source)}${board.name}`;
  const open = () => {
    unflipCards();
    onPress();
  };
  return (
    <TiltPressable onPress={flipped ? unflipCards : onPress} onLongPress={() => flipCard(id)} style={size} accessibilityLabel={board.name}>
      <FlipCover
        id={id}
        style={StyleSheet.absoluteFill}
        front={<BoardFront source={source} board={board} cover={cover} shadow={colors.shadowCard} {...parallax} />}
        back={() => (
          <CardBack
            compact
            title={board.name}
            backdrop={cover}
            actions={[
              { icon: 'play', label: '播放', onPress: () => void playFrom(async () => remember((await sdk(source).leaderboard.getList(board.bangid, 1)).list), name) },
              { icon: 'right', label: '打开', onPress: open },
            ]}
          />
        )}
      />
    </TiltPressable>
  );
}

function BoardFront({
  source,
  board,
  cover,
  shadow,
  ...parallax
}: {
  source: OnlineSource;
  board: Board;
  cover: string | null;
  shadow: string;
  scrollY: SharedValue<number>;
  viewportHeight: number;
  contentY: number;
}) {
  return (
    <View style={[StyleSheet.absoluteFill, styles.board, { boxShadow: shadow }]}>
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
    </View>
  );
}

const styles = StyleSheet.create({
  inner: { paddingHorizontal: HALF_GAP, paddingTop: 6 },
  cell: { paddingHorizontal: HALF_GAP, paddingBottom: 22 },
  footer: { paddingHorizontal: HALF_GAP },
  tile: { overflow: 'hidden', borderRadius: radius.card },
  secHead: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'baseline', marginBottom: space.s },
  filters: { flexDirection: 'row', alignItems: 'center', gap: space.l, flexShrink: 1 },
  boards: { flexDirection: 'row', flexWrap: 'wrap', gap: layout.wall.columnGap },
  board: { overflow: 'hidden', borderRadius: radius.card },
  boardSrc: { position: 'absolute', left: 10, top: 10 },
  boardName: { position: 'absolute', left: 10, right: 10, bottom: 9 },
  section: { marginTop: space.xxxl },
  cap: { gap: 3, paddingTop: 10, paddingHorizontal: 1 },
  capTitle: { fontFamily: 'LXGWWenKaiScreen' },
});
