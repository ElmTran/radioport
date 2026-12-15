/**
 * App 主体：顶部 tab 三页 + 推入页栈 + 播放页 + 底部面板 + 提示条。
 * 层级从下到上：页面 → 推入页 → 播放页（含 mini 条）→ 面板 → 提示条。
 *
 * 性能：
 * - 推入页栈单独订阅 stack，push / pop 时 tab 三页不重渲染。
 * - 推入页完全盖住下面一层时，下面那层 opacity 设成 0：Android 不画 alpha 为 0 的节点，
 *   省掉被盖住的整页重绘（mini 条的实时模糊要把整个 BlurTargetView 再画一遍，也跟着省）。
 */
import { memo, useCallback, useEffect, useMemo, useRef, type ComponentRef, type ReactNode } from 'react';
import { BackHandler, StyleSheet, View, type ViewStyle } from 'react-native';
import { BlurTargetView } from 'expo-blur';
import Animated, { makeMutable, useAnimatedStyle, type SharedValue } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { DiscoverPage } from '@/features/discover/DiscoverPage';
import { LibraryDialogs } from '@/features/library/LibraryDialogs';
import { LibraryPage } from '@/features/library/LibraryPage';
import { Player } from '@/features/player/Player';
import { SearchPage } from '@/features/search/SearchPage';
import { AppUpdateLayer } from '@/features/settings/AppUpdateLayer';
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
import { lyricsOpen, playerOpen, useShell, type Pushed, type StackEntry } from './state';
import { TabPager } from './TabPager';
import { Toast } from './Toast';
import { useIntro } from './intro';

const openSettings = () => useShell.getState().push({ kind: 'settings' });

export function AppShell() {
  const insets = useSafeAreaInsets();
  const { reducedMotion } = useTheme();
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

  // 引用不变：推入页栈重渲染时 React 直接跳过 tab 三页
  const base = useMemo(
    () => (
      <Animated.View style={[styles.fill, intro]}>
        <TabPager
          top={insets.top}
          onOpenSettings={openSettings}
          pages={[
            <LibraryPage key="lib" bottomInset={bottomInset} />,
            <DiscoverPage key="dis" bottomInset={bottomInset} />,
            <SearchPage key="sea" bottomInset={bottomInset} />,
          ]}
        />
      </Animated.View>
    ),
    [intro, insets.top, bottomInset],
  );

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
            <Stack base={base} bottomInset={bottomInset} />
          </Animated.View>
        </BlurTargetView>
        <Player blurTarget={blurTarget} />
        <Sheets />
        <AppUpdateLayer />
        <SourcesLayer />
        <LibraryDialogs />
        <Toast />
      </View>
    </BlurTargetProvider>
  );
}

/** 最上面一层之上没有东西：覆盖进度永远是 0 */
const NOTHING_ABOVE = makeMutable(0);

/** 每一层推入页的进度，按 key 存：下面一层要读上面一层的进度来决定画不画 */
const layerProgress = new Map<number, SharedValue<number>>();

function progressOf(key: number | undefined): SharedValue<number> {
  if (key === undefined) return NOTHING_ABOVE;
  let p = layerProgress.get(key);
  if (!p) {
    p = makeMutable(0);
    layerProgress.set(key, p);
  }
  return p;
}

/**
 * 推入页栈：每一层自己管理进出动画；pop 只标记 closing，动画结束后再移除。
 * base 是最底下的 tab 页，和各层一样，被上一层盖满时不画。
 */
function Stack({ base, bottomInset }: { base: ReactNode; bottomInset: number }) {
  const stack = useShell((s) => s.stack);

  useEffect(() => {
    for (const key of layerProgress.keys()) if (!stack.some((e) => e.key === key)) layerProgress.delete(key);
  }, [stack]);

  return (
    <>
      <Covered above={progressOf(stack[0]?.key)} style={styles.fill}>
        {base}
      </Covered>
      {stack.map((e, i) => (
        <StackLayer key={e.key} entry={e} progress={progressOf(e.key)} above={progressOf(stack[i + 1]?.key)} bottomInset={bottomInset} />
      ))}
    </>
  );
}

/** 上一层完全展开（盖满）时这一层 opacity 为 0。上一层一开始往回退，同一帧就重新画出来 */
function Covered({ above, style, children }: { above: SharedValue<number>; style: ViewStyle; children: ReactNode }) {
  const hide = useAnimatedStyle(() => ({ opacity: above.value > 0.999 ? 0 : 1 }));
  return (
    <Animated.View style={[style, hide]} pointerEvents="box-none">
      {children}
    </Animated.View>
  );
}

/** 歌单详情是长列表，等它第一屏画好再滑入；设置这类短页面直接滑 */
const waitsForReady = (p: Pushed) => p.kind !== 'sources' && p.kind !== 'settings' && p.kind !== 'cloud';

const StackLayer = memo(function StackLayer({
  entry,
  progress,
  above,
  bottomInset,
}: {
  entry: StackEntry;
  progress: SharedValue<number>;
  above: SharedValue<number>;
  bottomInset: number;
}) {
  const remove = useShell((s) => s.remove);
  const onClosed = useCallback(() => remove(entry.key), [remove, entry.key]);
  const { page } = entry;

  return (
    <Covered above={above} style={StyleSheet.absoluteFill}>
      <UnderDim progress={progress} />
      <PushPage progress={progress} closing={entry.closing} onClosed={onClosed} waitForReady={waitsForReady(page)}>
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
    </Covered>
  );
});

const styles = StyleSheet.create({
  fill: { flex: 1 },
});
