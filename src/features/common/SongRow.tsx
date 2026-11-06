/**
 * 歌曲行（S1、S2、S3 共用）：小封面、文楷歌名、歌手，右侧时长或正在播放竖条。
 */
import { useEffect } from 'react';
import { StyleSheet, View } from 'react-native';

import type { MusicInfo } from '@/core/types/music';
import { usePlayer, QUALITY_LABEL } from '@/store/player';
import { requestCover } from '@/store/covers';
import { bestQuality, useCoverUrl } from '@/store/songs';
import { Cover, Hairline, Icon, NowPlayingBars, Pressable, Text } from '@/ui/components';
import { useTheme } from '@/ui/theme';
import { layout, radius, space } from '@/ui/tokens';

type Props = {
  song: MusicInfo;
  sub?: string;
  /** 行左右是否带页边距（在已有边距的容器里用 false） */
  padded?: boolean;
  showQuality?: boolean;
  last?: boolean;
  /** 多选时有值：右边换成勾选框，点整行就是勾选 */
  checked?: boolean;
  onPress: () => void;
  onMore?: () => void;
};

export function SongRow({ song, sub, padded = true, showQuality, last, checked, onPress, onMore }: Props) {
  const { colors } = useTheme();
  const isCurrent = usePlayer((s) => s.state !== 'idle' && s.queue[s.index] === song.id);
  const playing = usePlayer((s) => s.state === 'playing');
  const cover = useCoverUrl(song);
  // 行出现时排队补封面；requestCover 对同一首只取一次，重复调用没关系
  useEffect(() => {
    if (!cover) requestCover(song);
  }, [song, cover]);
  const quality = showQuality ? bestQuality(song) : null;
  const interval = song.interval && song.interval !== '--/--' ? song.interval : '--:--';

  return (
    <Pressable
      onPress={onPress}
      onLongPress={checked === undefined ? onMore : undefined}
      accessibilityLabel={`${song.name}，${song.singer}`}
      accessibilityState={checked === undefined ? undefined : { checked }}
    >
      <View style={[styles.row, padded && styles.padded]}>
        <Cover uri={cover} seed={song.name} style={[styles.cover, { backgroundColor: colors.surface }]} rounded />
        <View style={styles.text}>
          <Text variant="song" ink={isCurrent ? 'inkStrong' : 'ink'} numberOfLines={1}>
            {song.name}
          </Text>
          <Text variant="uiSmall" ink="inkMuted" numberOfLines={1}>
            {sub ?? song.singer}
          </Text>
        </View>
        {checked !== undefined ? (
          <View style={[styles.check, { borderColor: checked ? colors.accent : colors.hairStrong, backgroundColor: checked ? colors.accent : undefined }]}>
            {checked ? <Icon name="check" size={14} color={colors.bg} /> : null}
          </View>
        ) : (
          <View style={styles.end}>
            {isCurrent ? (
              <NowPlayingBars active={playing} />
            ) : quality ? (
              <View style={styles.stack}>
                <View style={[styles.q, { borderColor: colors.hairStrong }]}>
                  <Text variant="number" ink="inkMuted">
                    {QUALITY_LABEL[quality] ?? quality}
                  </Text>
                </View>
                <Text variant="duration" ink="inkFaint">
                  {interval}
                </Text>
              </View>
            ) : (
              <Text variant="duration" ink="inkFaint">
                {interval}
              </Text>
            )}
            {onMore ? (
              <Pressable onPress={onMore} style={styles.more} accessibilityLabel="更多">
                <Icon name="more" size={18} ink="inkFaint" />
              </Pressable>
            ) : null}
          </View>
        )}
      </View>
      {last ? null : <Hairline style={padded ? styles.linePadded : styles.line} />}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  row: { height: layout.rowHeight, flexDirection: 'row', alignItems: 'center', gap: layout.rowGap },
  padded: { paddingHorizontal: layout.pagePad },
  cover: { width: layout.rowCover, height: layout.rowCover, borderRadius: radius.thumb },
  text: { flex: 1, minWidth: 0, gap: 3 },
  end: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  stack: { alignItems: 'flex-end', gap: 6 },
  q: { borderWidth: 1, borderRadius: radius.thumb, paddingHorizontal: 5, paddingTop: 3, paddingBottom: 2 },
  check: { width: 22, height: 22, borderRadius: radius.pill, borderWidth: 1, alignItems: 'center', justifyContent: 'center' },
  more: { width: 32, height: 40, alignItems: 'center', justifyContent: 'center', marginRight: -space.s },
  line: { marginLeft: layout.rowCover + layout.rowGap },
  linePadded: { marginLeft: layout.pagePad + layout.rowCover + layout.rowGap, marginRight: layout.pagePad },
});
