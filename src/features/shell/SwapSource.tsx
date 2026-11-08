/**
 * 换源面板：在五个平台按"歌名 歌手"搜这首歌，选一个版本替换它。
 *
 * - 每个平台一段，最像的那首（和自动换源同样的规则）排第一并标"最像"；每段先露 3 首，可以展开。
 * - 原平台排在最后：同一个平台上可能有这首歌的其他版本。
 * - 选中后，所有歌单、最近播放、播放队列里的这首都换成新版本，位置不变；
 *   换的是正在放的那首，就从头播新版本。
 */
import { useState } from 'react';
import { ScrollView, StyleSheet, View } from 'react-native';

import { searchForSwap, type SwapOptions } from '@/core/sdk/find-music';
import { isOnline, ONLINE_SOURCES, type MusicInfoOnline, type OnlineSource } from '@/core/types/music';
import { Status } from '@/features/common/Status';
import { useAsync } from '@/store/async';
import { swapSong } from '@/store/library';
import { QUALITY_LABEL, SOURCE_NAME, usePlayer } from '@/store/player';
import { currentUrlSource, sdk } from '@/store/services';
import { albumOf, bestQuality, getSong } from '@/store/songs';
import { Hairline, Pressable, Text } from '@/ui/components';
import { useTheme } from '@/ui/theme';
import { hairline, layout, radius, space } from '@/ui/tokens';

import { useShell } from './state';

/** 每个平台先露几首 */
const PREVIEW = 3;

const sourceName = (s: string): string => SOURCE_NAME[s] ?? s;

export function SwapSource({ songId }: { songId: string }) {
  const openSheet = useShell((s) => s.openSheet);
  const { colors } = useTheme();
  const song = getSong(songId);
  if (!song || !isOnline(song)) return null;

  const order: OnlineSource[] = [...ONLINE_SOURCES.filter((s) => s !== song.source), song.source];
  const urlSource = currentUrlSource();

  const choose = (next: MusicInfoOnline) => {
    const lists = swapSong(song.id, next);
    usePlayer.getState().swap(song.id, next);
    usePlayer.getState().showToast(`已换成${sourceName(next.source)}的版本`, lists ? `${lists} 个歌单里的这首也一起换了` : undefined);
    openSheet(null);
  };

  return (
    <View style={styles.flex}>
      <View style={[styles.head, { borderBottomColor: colors.hair }]}>
        <View style={styles.title}>
          <Text variant="sheetTitle" ink="inkStrong">
            换源
          </Text>
          <Text variant="meta" ink="inkFaint">
            现在来自{sourceName(song.source)}
          </Text>
        </View>
        <Text variant="uiSmall" ink="inkMuted" numberOfLines={1}>
          {song.name} · {song.singer}
        </Text>
      </View>
      <ScrollView contentContainerStyle={styles.list}>
        {order.map((source) => (
          <PlatformSection
            key={source}
            song={song}
            source={source}
            // 还没有音源（或者音源还在初始化）时不提示
            supported={!urlSource || !!urlSource.qualities(source)}
            onPick={choose}
          />
        ))}
      </ScrollView>
    </View>
  );
}

function PlatformSection({
  song,
  source,
  supported,
  onPick,
}: {
  song: MusicInfoOnline;
  source: OnlineSource;
  supported: boolean;
  onPick: (m: MusicInfoOnline) => void;
}) {
  const [expanded, setExpanded] = useState(false);
  const r = useAsync<SwapOptions>(`swap:${source}:${song.id}`, () => searchForSwap(song, sdk(source)), { cache: true });
  const list = r.data?.list ?? [];
  const shown = expanded ? list : list.slice(0, PREVIEW);

  return (
    <View style={styles.section}>
      <View style={styles.sectionHead}>
        <Text variant="kicker" ink="inkMuted">
          {sourceName(source)}
          {source === song.source ? ' · 当前平台' : ''}
        </Text>
        {supported ? null : (
          <Text variant="meta" ink="inkFaint">
            当前音源不支持
          </Text>
        )}
      </View>
      {r.loading ? (
        <Status text="正在搜索" busy />
      ) : r.error ? (
        <Status text={`搜索失败：${r.error}`} onRetry={r.retry} />
      ) : list.length ? null : (
        <Status text="没有找到" />
      )}
      {shown.map((m, i) => (
        <Candidate key={m.id} music={m} best={m.id === r.data?.best} last={i === shown.length - 1} onPress={() => onPick(m)} />
      ))}
      {!expanded && list.length > PREVIEW ? (
        <Pressable onPress={() => setExpanded(true)} style={styles.more}>
          <Text variant="ui" ink="inkMuted">
            展开其余 {list.length - PREVIEW} 首
          </Text>
        </Pressable>
      ) : null}
    </View>
  );
}

function Candidate({ music, best, last, onPress }: { music: MusicInfoOnline; best: boolean; last: boolean; onPress: () => void }) {
  const { colors } = useTheme();
  const quality = bestQuality(music);
  const album = albumOf(music);
  const interval = music.interval && music.interval !== '--/--' ? music.interval : '--:--';
  return (
    <Pressable onPress={onPress} accessibilityLabel={`换成${sourceName(music.source)}的「${music.name}」，${music.singer}`}>
      <View style={styles.row}>
        <View style={styles.text}>
          <View style={styles.nameLine}>
            <Text variant="song" ink="ink" numberOfLines={1} style={styles.shrink}>
              {music.name}
            </Text>
            {best ? (
              <View style={[styles.badge, { borderColor: colors.accent }]}>
                <Text variant="number" ink="accent">
                  最像
                </Text>
              </View>
            ) : null}
          </View>
          <Text variant="uiSmall" ink="inkMuted" numberOfLines={1}>
            {album ? `${music.singer} · ${album}` : music.singer}
          </Text>
        </View>
        <View style={styles.end}>
          {quality ? (
            <Text variant="number" ink="inkMuted">
              {QUALITY_LABEL[quality] ?? quality}
            </Text>
          ) : null}
          <Text variant="duration" ink="inkFaint">
            {interval}
          </Text>
        </View>
      </View>
      {last ? null : <Hairline />}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1, minWidth: 0 },
  head: { gap: space.xs, paddingTop: space.xxl - space.xxs, paddingBottom: space.l, paddingHorizontal: layout.pagePad, borderBottomWidth: hairline },
  title: { flexDirection: 'row', alignItems: 'baseline', gap: space.m - space.xxs },
  list: { paddingBottom: space.xxxl + space.s },
  section: { paddingHorizontal: layout.pagePad, marginTop: space.l },
  sectionHead: { flexDirection: 'row', alignItems: 'baseline', justifyContent: 'space-between', paddingVertical: space.xs },
  row: { height: layout.queueRowHeight, flexDirection: 'row', alignItems: 'center', gap: space.m },
  text: { flex: 1, minWidth: 0, gap: space.xxs + space.hair },
  nameLine: { flexDirection: 'row', alignItems: 'center', gap: space.s },
  shrink: { flexShrink: 1 },
  badge: { borderWidth: hairline, borderRadius: radius.badge, paddingHorizontal: space.xs, paddingTop: space.xxs, paddingBottom: space.hair },
  end: { alignItems: 'flex-end', gap: space.xs },
  more: { paddingVertical: space.m },
});
