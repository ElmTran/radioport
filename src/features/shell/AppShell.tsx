/**
 * App 主体：顶部 tab 三页 + 推入页栈 + 播放页 + 底部面板 + 提示条。
 * 层级从下到上：页面 → 推入页 → 播放页（含 mini 条）→ 面板 → 提示条。
 */
import { useCallback, useEffect, useRef, type ComponentRef } from 'react';
import { BackHandler, StyleSheet, View } from 'react-native';
import { BlurTargetView } from 'expo-blur';
import Animated, { useAnimatedStyle, useSharedValue } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { DiscoverPage } from '@/features/discover/DiscoverPage';
import { LibraryDialogs } from '@/features/library/LibraryDialogs';
import { LibraryPage } from '@/features/library/LibraryPage';
import { Player } from '@/features/player/Player';
import { SearchPage } from '@/features/search/SearchPage';
import { CloudPage } from '@/features/settings/CloudPage';
import { SettingsPage } from '@/features/settings/SettingsPage';
import { SourcesPage } from '@/features/sources/SourcesPage';
import { SourcesLayer } from '@/features/sources/SourcesLayer';
import { usePlayerRuntime } from '@/store/player';
import { BlurTargetProvider } from '@/ui/components';
import { springTo } from '@/ui/motion/spring';
import { useTheme } from '@/ui/theme';
import { choreography, layout } from '@/ui/tokens';

import { PlaylistDetail } from './PlaylistDetail';
import { PushPage, UnderDim } from './PushPage';
import { Sheets } from './Sheets';
import { lyricsOpen, playerOpen, useShell, type StackEntry } from './state';
import { TabPager } from './TabPager';
import { Toast } from './Toast';
import { useIntro } from './intro';

export function AppShell() {
  const insets = useSafeAreaInsets();
  const { reducedMotion } = useTheme();
  const stack = useShell((s) => s.stack);
  const push = useShell((s) => s.push);
  usePlayerRuntime();
  // mini 条模糊的是它底下的页面：Android 上要先把被模糊的内容包进 BlurTargetView
  const blurTarget = useRef<ComponentRef<typeof View> | null>(null);

  // 底部留出 mini 条的位置
  const bottomInset = insets.bottom + layout.mini.bottom + layout.mini.height + 40;

  // I3 展开时下层缩小
  const under = useAnimatedStyle(() => {
    const p = playerOpen.value;
    return p > 0.0005 ? { transform: [{ scale: 1 - choreography.expand.underScale * p }] } : { transform: [{ scale: 1 }] };
  });

  const intro = useIntro();

  // 返回键：先收面板，再收歌词、播放页，再退推入页
  useEffect(() => {
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      const s = useShell.getState();
      if (s.sheet && !s.sheetClosing) {
        s.openSheet(null);
        return true;
      }
      if (lyricsOpen.value > 0.5) {
        springTo(lyricsOpen, 0, 0, reducedMotion);
        return true;
      }
      if (playerOpen.value > 0.5) {
        springTo(playerOpen, 0, 0, reducedMotion);
        s.setPlayerExpanded(false);
        return true;
      }
      if (s.stack.some((e) => !e.closing)) {
        s.pop();
        return true;
      }
      return false;
    });
    return () => sub.remove();
  }, [reducedMotion]);

  return (
    <BlurTargetProvider target={blurTarget}>
      <View style={styles.fill}>
        <BlurTargetView ref={blurTarget} style={styles.fill}>
          <Animated.View style={[styles.fill, under]}>
            <Animated.View style={[styles.fill, intro]}>
              <TabPager
                top={insets.top}
                onOpenSettings={() => push({ kind: 'settings' })}
                pages={[
                  <LibraryPage key="lib" bottomInset={bottomInset} />,
                  <DiscoverPage key="dis" bottomInset={bottomInset} />,
                  <SearchPage key="sea" bottomInset={bottomInset} />,
                ]}
              />
            </Animated.View>
            <Stack stack={stack} bottomInset={bottomInset} />
          </Animated.View>
        </BlurTargetView>
        <Player blurTarget={blurTarget} />
        <Sheets />
        <SourcesLayer />
        <LibraryDialogs />
        <Toast />
      </View>
    </BlurTargetProvider>
  );
}

/** 推入页栈：每一层自己管理进出动画；pop 只标记 closing，动画结束后再移除 */
function Stack({ stack, bottomInset }: { stack: StackEntry[]; bottomInset: number }) {
  return (
    <>
      {stack.map((e) => (
        <StackLayer key={e.key} entry={e} bottomInset={bottomInset} />
      ))}
    </>
  );
}

function StackLayer({ entry, bottomInset }: { entry: StackEntry; bottomInset: number }) {
  const progress = useSharedValue(0);
  const remove = useShell((s) => s.remove);
  const onClosed = useCallback(() => remove(entry.key), [remove, entry.key]);
  const { page } = entry;

  return (
    <>
      <UnderDim progress={progress} />
      <PushPage progress={progress} closing={entry.closing} onClosed={onClosed}>
        {page.kind === 'sources' ? (
          <SourcesPage bottomInset={bottomInset} />
        ) : page.kind === 'settings' ? (
          <SettingsPage bottomInset={bottomInset} />
        ) : page.kind === 'cloud' ? (
          <CloudPage bottomInset={bottomInset} />
        ) : (
          <PlaylistDetail page={page} bottomInset={bottomInset} />
        )}
      </PushPage>
    </>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
});
