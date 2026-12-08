/**
 * 底部面板：S6 队列、歌曲操作。下拉关闭，按速度决定。
 */
import { useEffect, useState } from 'react';
import { ScrollView, StyleSheet, useWindowDimensions, View } from 'react-native';
import { GestureDetector, usePanGesture } from 'react-native-gesture-handler';
import Animated, { useAnimatedStyle, useSharedValue } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { scheduleOnRN } from 'react-native-worklets';

import type { SonglistTag } from '@/core/sdk/types';
import { isOnline, QUALITY_ORDER, type MusicInfo, type OnlineSource, type Quality } from '@/core/types/music';
import { Status } from '@/features/common/Status';
import { openLibraryDialog, refetchSavedList } from '@/features/library/actions';
import { addToPlaylist, isLove, movePlaylist, moveToPlaylist, removeFromPlaylist, toggleLove, useIsLoved, usePlaylists } from '@/store/library';
import { useAsync } from '@/store/async';
import { MODE_LABEL, QUALITY_LABEL, SOURCE_NAME, useCurrentSong, usePlayer } from '@/store/player';
import { sdk } from '@/store/services';
import { albumOf, getSong, useCoverUrl } from '@/store/songs';
import { Cover, GlassFill, Hairline, Icon, Pressable, Text, useGlassFrame, type IconName } from '@/ui/components';
import { clamp, perMs, progressVelocity, settleOpen } from '@/ui/motion/physics';
import { springTo } from '@/ui/motion/spring';
import { useTheme } from '@/ui/theme';
import { hairline, icon, layout, radius, release, space } from '@/ui/tokens';

import { useShell } from './state';
import { SwapSource } from './SwapSource';

export function Sheets() {
  const sheet = useShell((s) => s.sheet);
  const closing = useShell((s) => s.sheetClosing);
  const openSheet = useShell((s) => s.openSheet);
  const clearSheet = useShell((s) => s.clearSheet);

  if (!sheet) return null;
  return (
    <SheetFrame
      key={sheet.kind === 'song' ? `song-${sheet.songId}-${sheet.playlistId ?? ''}` : sheet.kind === 'playlist' ? `playlist-${sheet.id}` : sheet.kind}
      closing={closing}
      tall={sheet.kind === 'queue' || sheet.kind === 'tags' || sheet.kind === 'swap' || sheet.kind === 'choose'}
      onRequestClose={() => openSheet(null)}
      onClosed={clearSheet}
    >
      {sheet.kind === 'queue' ? (
        <Queue />
      ) : sheet.kind === 'song' ? (
        <SongActions songId={sheet.songId} playlistId={sheet.playlistId} />
      ) : sheet.kind === 'swap' ? (
        <SwapSource songId={sheet.songId} />
      ) : sheet.kind === 'quality' ? (
        <QualityPicker songId={sheet.songId} />
      ) : sheet.kind === 'choose' ? (
        <ChooseSheet title={sheet.title} options={sheet.options} value={sheet.value} onPick={sheet.onPick} />
      ) : sheet.kind === 'playlist' ? (
        <PlaylistActions id={sheet.id} />
      ) : sheet.kind === 'pick' ? (
        <PickPlaylist songs={sheet.songs} moveFrom={sheet.moveFrom} onDone={sheet.onDone} />
      ) : (
        <TagPicker source={sheet.source} current={sheet.current} onPick={sheet.onPick} />
      )}
    </SheetFrame>
  );
}

function SheetFrame({
  children,
  closing,
  tall,
  onRequestClose,
  onClosed,
}: {
  children: React.ReactNode;
  closing: boolean;
  tall: boolean;
  onRequestClose: () => void;
  onClosed: () => void;
}) {
  const { height: H } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const { colors, reducedMotion } = useTheme();
  const v = useSharedValue(0);
  const [h, setH] = useState(tall ? Math.min(612, H * 0.75) : 400);
  const frame = useGlassFrame({ top: true });
  // 盖在播放页上时，实时模糊只能模糊到播放页下面的页面，改用模糊过的当前封面当底
  const overPlayer = useShell((s) => s.playerExpanded);
  const cover = useCoverUrl(useCurrentSong());

  useEffect(() => {
    springTo(v, closing ? 0 : 1, 0, reducedMotion, undefined, (done) => {
      'worklet';
      if (done && closing) scheduleOnRN(onClosed);
    });
  }, [closing, v, reducedMotion, onClosed]);

  const pan = usePanGesture({
    activeOffsetY: release.slop,
    failOffsetX: [-release.slop, release.slop],
    onUpdate: (e) => {
      'worklet';
      v.set(clamp(1 - e.translationY / h, 0, 1));
    },
    onDeactivate: (e) => {
      'worklet';
      const vy = perMs(e.velocityY);
      const stay = settleOpen(-vy, v.value, release.sheet.velocity, release.sheet.position);
      if (stay) springTo(v, 1, progressVelocity(vy, h, -1), reducedMotion);
      else scheduleOnRN(onRequestClose);
    },
  });

  const scrim = useAnimatedStyle(() => ({ opacity: v.value }));
  const panel = useAnimatedStyle(() => ({ transform: [{ translateY: (1 - v.value) * (h + 8) }] }));

  return (
    <>
      <Animated.View style={[StyleSheet.absoluteFill, { backgroundColor: colors.scrim }, scrim]}>
        <Pressable style={StyleSheet.absoluteFill} onPress={onRequestClose} accessibilityLabel="关闭">
          <View />
        </Pressable>
      </Animated.View>
      <Animated.View
        onLayout={(e) => setH(e.nativeEvent.layout.height)}
        style={[
          styles.sheet,
          frame,
          { paddingBottom: insets.bottom },
          tall && { height: Math.min(612, H * 0.75) + insets.bottom },
          panel,
        ]}
      >
          <GlassFill top backdrop={overPlayer ? (cover ?? null) : undefined} />
          {/* 只有顶部这条把手带接收下拉手势：手势绑在整块面板上会和里面的 ScrollView 抢，
              列表往下滑时直接把抽屉拖掉了。内容区滚动不受影响 */}
          <GestureDetector gesture={pan}>
            <View style={styles.grabZone} accessibilityLabel="下拉关闭">
              <View style={[styles.grab, { backgroundColor: colors.hairStrong }]} />
            </View>
          </GestureDetector>
          {children}
        </Animated.View>
    </>
  );
}

/** S6 队列：当前一首用 ember 圆点，点击跳转，移除按钮代替左滑 */
function Queue() {
  const queue = usePlayer((s) => s.queue);
  const index = usePlayer((s) => s.index);
  const mode = usePlayer((s) => s.mode);
  const jump = usePlayer((s) => s.jump);
  const remove = usePlayer((s) => s.remove);
  const move = usePlayer((s) => s.move);
  const cycleMode = usePlayer((s) => s.cycleMode);
  const { colors } = useTheme();
  const modeIcon: IconName = mode === 'single-loop' ? 'repeat1' : mode === 'random' ? 'shuffle' : mode === 'sequence' ? 'sequence' : 'repeat';

  return (
    <View style={styles.flex}>
      <View style={[styles.qHead, { borderBottomColor: colors.hair }]}>
        <View style={styles.qTitle}>
          <Text variant="sheetTitle" ink="inkStrong">
            播放队列
          </Text>
          <Text variant="meta" ink="inkFaint">
            {queue.length} 首
          </Text>
        </View>
        <Pressable onPress={cycleMode} style={styles.qMode}>
          <Icon name={modeIcon} size={16} ink="inkMuted" />
          <Text variant="uiSmall" ink="inkMuted">
            {MODE_LABEL[mode]}
          </Text>
        </Pressable>
      </View>
      <ScrollView contentContainerStyle={styles.qList}>
        {queue.map((id, i) => {
          const s = getSong(id);
          if (!s) return null;
          const current = i === index;
          return (
            <View key={`${id}-${i}`}>
              <Pressable onPress={() => jump(i)} onLongPress={() => i > 0 && move(i, i - 1)}>
                <View style={styles.qRow}>
                  <View style={styles.qNo}>
                    {current ? (
                      <View style={[styles.qDot, { backgroundColor: colors.accent }]} />
                    ) : (
                      <Text variant="duration" ink="inkFaint">
                        {String(i + 1).padStart(2, '0')}
                      </Text>
                    )}
                  </View>
                  <SongCover song={s} />
                  <View style={styles.flex}>
                    <Text variant="song" ink={current ? 'inkStrong' : 'ink'} numberOfLines={1}>
                      {s.name}
                    </Text>
                    <Text variant="uiSmall" ink="inkMuted" numberOfLines={1}>
                      {s.singer}
                    </Text>
                  </View>
                  {current ? null : (
                    <Pressable onPress={() => remove(i)} style={styles.qBtn} accessibilityLabel="从队列移除">
                      <Icon name="x" size={16} ink="inkFaint" />
                    </Pressable>
                  )}
                </View>
              </Pressable>
              <Hairline style={styles.qLine} />
            </View>
          );
        })}
        <Text variant="uiSmall" ink="inkFaint" style={styles.qTip}>
          长按一首往上挪一位。拖拽排序会在真机上调好手感后加上。
        </Text>
      </ScrollView>
    </View>
  );
}

function SongCover({ song }: { song: MusicInfo }) {
  const uri = useCoverUrl(song);
  return <Cover uri={uri} seed={song.name} style={styles.qCover} rounded />;
}

function SongActions({ songId, playlistId }: { songId: string; playlistId?: string }) {
  const s = getSong(songId);
  const playNext = usePlayer((st) => st.playNext);
  const showToast = usePlayer((st) => st.showToast);
  const openSheet = useShell((st) => st.openSheet);
  const playlists = usePlaylists();
  const loved = useIsLoved(songId);
  // 播放页的"更多"打开的就是正在放的这首，"下一首播放"对它没有意义
  const isCurrent = usePlayer((st) => st.state !== 'idle' && st.queue[st.index] === songId);
  const { colors } = useTheme();
  if (!s) return null;
  const done = (fn: () => void) => () => {
    fn();
    openSheet(null);
  };
  const addTo = (id: string, name: string) => () => {
    const added = addToPlaylist(id, [s]);
    showToast(added ? `已添加到「${name}」` : `「${name}」里已经有这首歌了`);
  };
  const love = playlists.find((p) => isLove(p.id));
  const others = playlists.filter((p) => !isLove(p.id) && p.id !== playlistId);
  const album = albumOf(s);

  return (
    <View style={styles.act}>
      <View style={[styles.actTitle, { borderBottomColor: colors.hair }]}>
        <SongCover song={s} />
        <View style={styles.flex}>
          <Text variant="song" ink="inkStrong" numberOfLines={1}>
            {s.name}
          </Text>
          <Text variant="uiSmall" ink="inkMuted" numberOfLines={1}>
            {album ? `${s.singer} · ${album}` : s.singer}
          </Text>
        </View>
      </View>
      <ScrollView style={styles.actList}>
        {isCurrent ? null : <ActionRow icon="plus" label="下一首播放" onPress={done(() => playNext(s))} />}
        {isOnline(s) ? <ActionRow icon="swap" label="换源" hint={SOURCE_NAME[s.source] ?? s.source} onPress={() => openSheet({ kind: 'swap', songId: s.id })} /> : null}
        {love && playlistId !== love.id ? (
          <ActionRow
            icon="heart"
            filled={loved}
            label={loved ? '从我喜欢移除' : '添加到我喜欢'}
            onPress={done(() => showToast(toggleLove(s) ? '已添加到「我喜欢」' : '已从「我喜欢」移除'))}
          />
        ) : null}
        {playlistId ? (
          <ActionRow
            icon="x"
            label="从这个歌单移除"
            onPress={done(() => {
              removeFromPlaylist(playlistId, [s.id]);
              showToast('已从歌单移除');
            })}
          />
        ) : null}
        {playlistId && others.length ? <ActionRow icon="right" label="移动到其他歌单" onPress={() => openSheet({ kind: 'pick', songs: [s], moveFrom: playlistId })} /> : null}
        {others.map((p) => (
          <ActionRow key={p.id} icon="queue" label={p.name} zh hint={`${p.count} 首`} onPress={done(addTo(p.id, p.name))} />
        ))}
        <ActionRow icon="plus" label="新建歌单并添加" onPress={done(() => openLibraryDialog({ kind: 'create', songs: [s] }))} />
      </ScrollView>
    </View>
  );
}

/** 歌单详情右上角的操作。"我喜欢"不能改名和删除，也不参与排序，没有这个面板 */
function PlaylistActions({ id }: { id: string }) {
  const openSheet = useShell((s) => s.openSheet);
  const playlists = usePlaylists();
  const { colors } = useTheme();
  const pl = playlists.find((p) => p.id === id);
  if (!pl) return null;
  // 第 0 个是"我喜欢"，它固定在第一位
  const at = playlists.indexOf(pl);
  const close = (fn: () => void) => () => {
    fn();
    openSheet(null);
  };
  return (
    <View style={styles.act}>
      <View style={[styles.actTitle, { borderBottomColor: colors.hair }]}>
        <View style={styles.flex}>
          <Text variant="song" ink="inkStrong" numberOfLines={1}>
            {pl.name}
          </Text>
          <Text variant="uiSmall" ink="inkMuted" numberOfLines={1}>
            {pl.count} 首
          </Text>
        </View>
      </View>
      <ScrollView style={styles.actList}>
        <ActionRow icon="edit" label="重命名" onPress={close(() => openLibraryDialog({ kind: 'rename', id, name: pl.name }))} />
        {/* 排序时面板不关：常常要连着挪几位 */}
        {at > 1 ? <ActionRow icon="up" label="在歌单墙上前移一位" onPress={() => movePlaylist(id, -1)} /> : null}
        {at < playlists.length - 1 ? <ActionRow icon="down" label="在歌单墙上后移一位" onPress={() => movePlaylist(id, 1)} /> : null}
        {pl.source && pl.sourceListId ? <ActionRow icon="refresh" label="从平台重新拉取" onPress={close(() => void refetchSavedList(pl))} /> : null}
        <ActionRow icon="trash" label="删除歌单" onPress={close(() => openLibraryDialog({ kind: 'delete', id, name: pl.name, count: pl.count }))} />
      </ScrollView>
    </View>
  );
}

/** 选一个歌单放这些歌：多选批量操作、单首移动共用 */
function PickPlaylist({ songs, moveFrom, onDone }: { songs: MusicInfo[]; moveFrom?: string; onDone?: () => void }) {
  const openSheet = useShell((s) => s.openSheet);
  const showToast = usePlayer((s) => s.showToast);
  const playlists = usePlaylists();
  const { colors } = useTheme();
  const verb = moveFrom ? '移动' : '添加';
  const pick = (id: string, name: string) => () => {
    if (moveFrom) {
      moveToPlaylist(moveFrom, id, songs);
      showToast(`已移动 ${songs.length} 首到「${name}」`);
    } else {
      const added = addToPlaylist(id, songs);
      showToast(added ? `已添加 ${added} 首到「${name}」` : `「${name}」里已经有这些歌了`);
    }
    onDone?.();
    openSheet(null);
  };
  return (
    <View style={styles.act}>
      <View style={[styles.actTitle, { borderBottomColor: colors.hair }]}>
        <Text variant="song" ink="inkStrong" numberOfLines={1} style={styles.flex}>
          {verb} {songs.length} 首到
        </Text>
      </View>
      <ScrollView style={styles.actList}>
        {playlists
          .filter((p) => p.id !== moveFrom)
          .map((p) => (
            <ActionRow key={p.id} icon={isLove(p.id) ? 'heart' : 'queue'} label={p.name} zh hint={`${p.count} 首`} onPress={pick(p.id, p.name)} />
          ))}
        <ActionRow
          icon="plus"
          label="新建歌单"
          onPress={() => {
            openLibraryDialog({ kind: 'create', songs, moveFrom, onDone });
            openSheet(null);
          }}
        />
      </ScrollView>
    </View>
  );
}

/** 歌单广场的分类。热门在前，其余按平台给的分组 */
function TagPicker({ source, current, onPick }: { source: OnlineSource; current: string | null; onPick: (tag: SonglistTag | null) => void }) {
  const openSheet = useShell((s) => s.openSheet);
  const { colors } = useTheme();
  const tags = useAsync(`tags:${source}`, () => sdk(source).songlist.getTags(), { cache: true });
  const pick = (tag: SonglistTag | null) => () => {
    onPick(tag);
    openSheet(null);
  };
  const groups = tags.data ? [{ name: '热门', list: tags.data.hotTags }, ...tags.data.tags].filter((g) => g.list.length) : [];
  return (
    <View style={styles.flex}>
      <View style={[styles.qHead, { borderBottomColor: colors.hair }]}>
        <Text variant="sheetTitle" ink="inkStrong">
          选择分类
        </Text>
      </View>
      <ScrollView contentContainerStyle={styles.qList}>
        <View style={styles.tagSection}>
          <View style={styles.tagGroup}>
            <TagChip label="全部分类" on={current === null} onPress={pick(null)} />
          </View>
        </View>
        {tags.loading ? <Status text="正在加载分类" busy /> : tags.error ? <Status text={`分类加载失败：${tags.error}`} onRetry={tags.retry} /> : null}
        {groups.map((g) => (
          <View key={g.name} style={styles.tagSection}>
            <Text variant="kicker" ink="inkFaint">
              {g.name}
            </Text>
            <View style={styles.tagGroup}>
              {g.list.map((t) => (
                <TagChip key={`${g.name}-${t.id}`} label={t.name} on={t.id === current} onPress={pick(t)} />
              ))}
            </View>
          </View>
        ))}
      </ScrollView>
    </View>
  );
}

/** 设置页的通用单选：一列选项，当前值打勾，点一下选中并关闭 */
function ChooseSheet({
  title,
  options,
  value,
  onPick,
}: {
  title: string;
  options: { value: string; label: string }[];
  value: string;
  onPick: (v: string) => void;
}) {
  const openSheet = useShell((s) => s.openSheet);
  const { colors } = useTheme();
  const pick = (v: string) => () => {
    onPick(v);
    openSheet(null);
  };
  return (
    <View style={styles.flex}>
      <View style={[styles.qHead, { borderBottomColor: colors.hair }]}>
        <Text variant="sheetTitle" ink="inkStrong">
          {title}
        </Text>
      </View>
      <ScrollView contentContainerStyle={styles.qList}>
        {options.map((o) => {
          const on = o.value === value;
          return (
            <Pressable key={o.value} onPress={pick(o.value)} accessibilityRole="radio" accessibilityState={{ selected: on }}>
              <View style={[styles.chooseRow, { borderBottomColor: colors.hair }]}>
                <Text variant="body" ink={on ? 'accent' : 'ink'} style={styles.flex}>
                  {o.label}
                </Text>
                {on ? <Icon name="check" size={icon.small} ink="accent" /> : null}
              </View>
            </Pressable>
          );
        })}
      </ScrollView>
    </View>
  );
}

/** 播放页切音质：列出当前音源在这个平台上能取到的音质，选一个就从当前位置重新取链 */
function QualityPicker({ songId }: { songId: string }) {
  const openSheet = useShell((s) => s.openSheet);
  const { colors } = useTheme();
  const song = getSong(songId);
  const current = usePlayer((s) => s.quality);
  const setQuality = usePlayer((s) => s.setQuality);

  const online = song && isOnline(song);
  // 全列出来：preload 只放行四种音质，音源脚本里更丰富的档位（Hi-Res、杜比全景声、母带、192k）
  // 在状态里传不过来；脚本自己会把取不到的音质映射到能给的档位
  const options = online ? QUALITY_ORDER : [];

  const pick = (quality: Quality) => () => {
    setQuality(quality);
    openSheet(null);
  };

  return (
    <View style={styles.flex}>
      <View style={[styles.qHead, { borderBottomColor: colors.hair }]}>
        <Text variant="sheetTitle" ink="inkStrong">
          选择音质
        </Text>
      </View>
      <ScrollView contentContainerStyle={styles.qList}>
        <View style={styles.tagSection}>
          {!online ? (
            <Text variant="uiSmall" ink="inkFaint">
              本地歌曲没有音质可选
            </Text>
          ) : options.length ? (
            <View style={styles.tagGroup}>
              {options.map((q) => (
                <TagChip key={q} label={QUALITY_LABEL[q] ?? q} on={q === current} onPress={pick(q)} />
              ))}
            </View>
          ) : (
            <Text variant="uiSmall" ink="inkFaint">
              当前音源取不到这首歌的音质信息
            </Text>
          )}
        </View>
        <Text variant="uiSmall" ink="inkFaint" style={styles.qTip}>
          切音质会从当前位置重新取链接；取不到时自动落到更低的音质。
        </Text>
      </ScrollView>
    </View>
  );
}

function TagChip({ label, on, onPress }: { label: string; on: boolean; onPress: () => void }) {
  const { colors } = useTheme();
  return (
    <Pressable onPress={onPress} style={[styles.chip, { borderColor: on ? colors.accent : colors.hairStrong }]} accessibilityRole="button" accessibilityState={{ selected: on }}>
      <Text variant="ui" ink={on ? 'accent' : 'inkMuted'} numberOfLines={1}>
        {label}
      </Text>
    </Pressable>
  );
}

function ActionRow({ icon, filled, label, hint, zh, onPress }: { icon: IconName; filled?: boolean; label: string; hint?: string; zh?: boolean; onPress: () => void }) {
  return (
    <Pressable onPress={onPress}>
      <View style={styles.actRow}>
        <Icon name={icon} size={19} ink={filled ? 'accent' : 'inkMuted'} filled={filled} />
        <Text variant={zh ? 'song' : 'body'} ink="ink" style={styles.flex}>
          {label}
        </Text>
        {hint ? (
          <Text variant="meta" ink="inkFaint">
            {hint}
          </Text>
        ) : null}
      </View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1, minWidth: 0 },
  sheet: { position: 'absolute', left: 0, right: 0, bottom: 0 },
  grabZone: { position: 'absolute', top: 0, left: 0, right: 0, height: space.xl + space.xs },
  grab: { position: 'absolute', alignSelf: 'center', top: 9, width: 36, height: 4, borderRadius: radius.pill },
  qHead: {
    flexDirection: 'row',
    alignItems: 'baseline',
    justifyContent: 'space-between',
    paddingTop: 30,
    paddingBottom: space.l,
    paddingHorizontal: layout.pagePad,
    borderBottomWidth: 1,
  },
  qTitle: { flexDirection: 'row', alignItems: 'baseline', gap: 10 },
  qMode: { flexDirection: 'row', alignItems: 'center', gap: 7, paddingVertical: 6, paddingLeft: 10 },
  qList: { paddingBottom: 48 },
  qRow: { height: layout.queueRowHeight, flexDirection: 'row', alignItems: 'center', gap: space.m, paddingLeft: layout.pagePad, paddingRight: space.m },
  qNo: { width: 22, justifyContent: 'center' },
  qDot: { width: 6, height: 6, borderRadius: radius.pill, marginLeft: 4 },
  qCover: { width: 40, height: 40 },
  qBtn: { width: 40, height: 48, alignItems: 'center', justifyContent: 'center' },
  qLine: { marginLeft: layout.pagePad + 86, marginRight: layout.pagePad },
  qTip: { marginTop: space.l, marginHorizontal: layout.pagePad },
  chooseRow: {
    height: layout.rowHeight,
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.m,
    paddingHorizontal: layout.pagePad,
    borderBottomWidth: hairline,
  },
  act: { paddingTop: 26, paddingBottom: 30 },
  actList: { maxHeight: 360 },
  actTitle: { flexDirection: 'row', alignItems: 'center', gap: 14, paddingHorizontal: layout.pagePad, paddingBottom: 14, borderBottomWidth: 1 },
  tagSection: { gap: space.s, paddingHorizontal: layout.pagePad, marginTop: space.l },
  tagGroup: { flexDirection: 'row', flexWrap: 'wrap', gap: space.s },
  actRow: { height: 54, flexDirection: 'row', alignItems: 'center', gap: 14, paddingHorizontal: layout.pagePad },
  chip: { height: space.xxl + space.xs, justifyContent: 'center', paddingHorizontal: space.m, borderWidth: hairline, borderRadius: radius.pill },
});
