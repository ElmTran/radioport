/**
 * S8 音源管理：西文大标题、已导入列表（状态、支持的平台和音质）、导入入口。
 * 现在用示例数据；接入音源运行时后改为真实状态。
 */
import { useState } from 'react';
import { ScrollView, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { PLATFORMS } from '@/features/discover/DiscoverPage';
import { usePlayer } from '@/store/player';
import { sample } from '@/store/sample';
import { Aperture, Hairline, Icon, Kicker, Pressable, Text } from '@/ui/components';
import { useTheme } from '@/ui/theme';
import { layout, radius, space } from '@/ui/tokens';

import { useShell } from '../shell/state';

export function SourcesPage({ bottomInset }: { bottomInset: number }) {
  const insets = useSafeAreaInsets();
  const { colors } = useTheme();
  const pop = useShell((s) => s.pop);
  const showToast = usePlayer((s) => s.showToast);
  const [active, setActive] = useState(sample.sources[0]?.id ?? '');
  const [busy, setBusy] = useState<string | null>(null);

  const retry = (id: string, name: string) => {
    setBusy(id);
    setTimeout(() => {
      setBusy(null);
      showToast('初始化超时', name);
    }, 1800);
  };

  return (
    <View style={styles.fill}>
      <ScrollView contentContainerStyle={{ paddingBottom: bottomInset }}>
        <View style={[styles.head, { paddingTop: insets.top + 72 }]}>
          <Kicker>设置 · 音源</Kicker>
          <View style={styles.titleRow}>
            <Text variant="display" ink="inkStrong">
              Sources
            </Text>
            <Text variant="sheetTitle" ink="inkMuted">
              音源
            </Text>
          </View>
          <Text variant="ui" ink="inkMuted" style={styles.lede}>
            音源只负责把一首歌换成可播放的链接。同一时间只启用一个；搜索、歌词和封面不经过音源。
          </Text>
        </View>

        <View style={[styles.list, { borderTopColor: colors.hairStrong }]}>
          {sample.sources.map((s) => {
            const isActive = s.id === active;
            const failed = s.status === 'failed';
            return (
              <Pressable key={s.id} onPress={() => !failed && setActive(s.id)} accessibilityState={{ selected: isActive }}>
                <View style={styles.src}>
                  <View style={[styles.radio, { borderColor: isActive ? colors.accent : colors.hairStrong }]}>
                    {isActive ? <View style={[styles.radioDot, { backgroundColor: colors.accent }]} /> : null}
                  </View>
                  <View style={styles.flex}>
                    <View style={styles.srcTop}>
                      <Text variant="song" ink="inkStrong">
                        {s.name}
                      </Text>
                      <Text variant="meta" ink="inkFaint">
                        v{s.version}
                      </Text>
                    </View>
                    <Text variant="uiSmall" ink="inkMuted" style={styles.srcMeta}>
                      {s.author} · {busy === s.id ? '正在初始化…' : failed ? '初始化失败' : '可用'}
                    </Text>
                    {failed ? (
                      <>
                        <View style={styles.err}>
                          <Icon name="alert" size={15} ink="inkMuted" />
                          <Text variant="uiSmall" ink="inkBody">
                            {'error' in s ? String(s.error) : '未知错误'}
                          </Text>
                        </View>
                        <Pressable onPress={() => retry(s.id, s.name)} style={[styles.pill, { borderColor: colors.hairStrong }]}>
                          {busy === s.id ? <Aperture size={15} /> : <Icon name="refresh" size={15} />}
                          <Text variant="ui" ink="inkStrong">
                            重试
                          </Text>
                        </Pressable>
                      </>
                    ) : (
                      <View style={styles.plats}>
                        {PLATFORMS.map(([k, name]) => {
                          const qs = (s.platforms as Record<string, string[]>)[k];
                          if (!qs?.length) return null;
                          return (
                            <View key={k} style={styles.platRow}>
                              <Text variant="uiSmall" ink="inkBody" style={styles.platName}>
                                {name}
                              </Text>
                              <Text variant="meta" ink="inkFaint">
                                {qs.join(' · ')}
                              </Text>
                            </View>
                          );
                        })}
                      </View>
                    )}
                  </View>
                </View>
                <Hairline />
              </Pressable>
            );
          })}
        </View>

        <View style={styles.imports}>
          <Kicker style={styles.importsTitle}>导入</Kicker>
          <ImportRow icon="file" label="从本地文件导入" hint=".js" />
          <ImportRow icon="link" label="从链接导入" hint="URL" />
        </View>
        <Text variant="uiSmall" ink="inkFaint" style={styles.foot}>
          兼容 LX Music 自定义源（API 2.0.0）。脚本在独立的沙箱里运行，切换音源时旧的会被停止。
        </Text>
      </ScrollView>

      <View style={[styles.bar, { top: insets.top }]}>
        <Pressable onPress={pop} style={[styles.round, { backgroundColor: colors.floating }]} accessibilityLabel="返回">
          <Icon name="left" size={20} />
        </Pressable>
      </View>
    </View>
  );
}

function ImportRow({ icon, label, hint }: { icon: 'file' | 'link'; label: string; hint: string }) {
  const showToast = usePlayer((s) => s.showToast);
  return (
    <Pressable onPress={() => showToast('导入功能会在接入音源运行时后开放')}>
      <View style={styles.importRow}>
        <Icon name={icon} size={19} ink="inkMuted" />
        <Text variant="body" ink="ink" style={styles.flex}>
          {label}
        </Text>
        <Text variant="meta" ink="inkFaint">
          {hint}
        </Text>
      </View>
      <Hairline />
    </Pressable>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  flex: { flex: 1, minWidth: 0 },
  head: { paddingHorizontal: layout.pagePad, paddingBottom: space.s },
  titleRow: { flexDirection: 'row', alignItems: 'baseline', gap: 10, marginVertical: 10 },
  lede: { lineHeight: 23 },
  list: { marginTop: 26, marginHorizontal: layout.pagePad, borderTopWidth: 1 },
  src: { flexDirection: 'row', gap: space.l, paddingVertical: 18 },
  radio: { width: 14, height: 14, marginTop: 5, borderRadius: radius.pill, borderWidth: 1, alignItems: 'center', justifyContent: 'center' },
  radioDot: { width: 6, height: 6, borderRadius: radius.pill },
  srcTop: { flexDirection: 'row', alignItems: 'baseline', gap: 10 },
  srcMeta: { marginTop: space.xs },
  plats: { marginTop: space.m, gap: 7 },
  platRow: { flexDirection: 'row', alignItems: 'baseline' },
  platName: { width: 64 },
  err: { flexDirection: 'row', alignItems: 'center', gap: 6, marginTop: 10 },
  pill: {
    alignSelf: 'flex-start',
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.s,
    height: 38,
    marginTop: space.m,
    paddingLeft: 13,
    paddingRight: space.l,
    borderWidth: 1,
    borderRadius: radius.pill,
  },
  imports: { marginTop: 34, marginHorizontal: layout.pagePad },
  importsTitle: { marginBottom: space.xs },
  importRow: { height: 56, flexDirection: 'row', alignItems: 'center', gap: 14 },
  foot: { marginTop: 18, marginHorizontal: layout.pagePad, lineHeight: 20 },
  bar: { position: 'absolute', left: 14, height: layout.headerHeight, justifyContent: 'center' },
  round: { width: 40, height: 40, borderRadius: radius.pill, alignItems: 'center', justifyContent: 'center' },
});
