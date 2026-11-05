/** 列表里的状态行：加载中（光圈转动）、出错（可重试）、空、到底（I8） */
import { StyleSheet, View } from 'react-native';

import { Aperture, Pressable, Text } from '@/ui/components';
import { space } from '@/ui/tokens';

export function Status({ text, busy, onRetry }: { text: string; busy?: boolean; onRetry?: () => void }) {
  return (
    <View style={styles.status}>
      {busy ? <Aperture size={15} /> : null}
      <Text variant="ui" ink="inkFaint" style={styles.flex} numberOfLines={2}>
        {text}
      </Text>
      {onRetry ? (
        <Pressable onPress={onRetry} style={styles.retry}>
          <Text variant="ui" ink="inkMuted">
            重试
          </Text>
        </Pressable>
      ) : null}
    </View>
  );
}

/** 分页列表底部该显示什么。没有要显示的返回 null */
export function PagedStatus({
  loading,
  error,
  done,
  count,
  onRetry,
  loadingText,
  emptyText,
}: {
  loading: boolean;
  error: string | null;
  done: boolean;
  count: number;
  onRetry: () => void;
  loadingText: string;
  emptyText: string;
}) {
  if (loading) return <Status text={count ? '正在加载更多' : loadingText} busy />;
  if (error) return <Status text={`加载失败：${error}`} onRetry={onRetry} />;
  if (!count) return <Status text={emptyText} />;
  if (done) return <Status text="没有更多了" />;
  return null;
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  status: { flexDirection: 'row', alignItems: 'center', gap: space.s, minHeight: 52, paddingVertical: space.m },
  retry: { paddingVertical: space.s, paddingLeft: space.m },
});
