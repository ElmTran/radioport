/**
 * S2 搜索：文楷输入框、平台切换；空时显示热搜和历史，输入时显示建议，提交后显示结果（滚动分页加载）。
 */
import { useEffect, useState } from 'react';
import { ScrollView, StyleSheet, TextInput, View } from 'react-native';

import type { OnlineSource } from '@/core/types/music';
import { platformName, PlatformTabs } from '@/features/common/PlatformTabs';
import { SongRow } from '@/features/common/SongRow';
import { PagedStatus, Status } from '@/features/common/Status';
import { usePlayFromList } from '@/features/common/play';
import { TAB_SEARCH, useShell } from '@/features/shell/state';
import { nearBottom, useAsync, usePaged } from '@/store/async';
import { useSearchHistory } from '@/store/search-history';
import { sdk } from '@/store/services';
import { albumOf, remember } from '@/store/songs';
import { Hairline, Icon, Kicker, Pressable, Text } from '@/ui/components';
import { useTheme } from '@/ui/theme';
import { fontSize, fontFamily, layout, radius, space } from '@/ui/tokens';

const PAGE_SIZE = 30;
/** 停止输入多久后再请求联想 */
const TIP_DELAY = 300;

export function SearchPage({ bottomInset }: { bottomInset: number }) {
  const { colors } = useTheme();
  const [q, setQ] = useState('');
  const [submitted, setSubmitted] = useState<string | null>(null);
  // 默认网易云：用户实测它的音质和曲库最好
  const [plat, setPlat] = useState<OnlineSource>('wy');
  const history = useSearchHistory((s) => s.list);
  const addHistory = useSearchHistory((s) => s.add);
  const clearHistory = useSearchHistory((s) => s.clear);
  const playFromList = usePlayFromList();
  const openSheet = useShell((s) => s.openSheet);
  const visited = useShell((s) => s.visited.includes(TAB_SEARCH));
  const platName = platformName(plat);

  const submit = (term: string) => {
    const t = term.trim();
    if (!t) return;
    setQ(t);
    setSubmitted(t);
    addHistory(t);
  };

  // 联想：输入停下来再请求；失败（比如咪咕的接口已下线）就只给出输入的原文
  const [tipTerm, setTipTerm] = useState('');
  useEffect(() => {
    const t = q.trim();
    const id = setTimeout(() => setTipTerm(t), TIP_DELAY);
    return () => clearTimeout(id);
  }, [q]);
  const typing = !!q.trim() && submitted === null;
  const tips = useAsync(typing && tipTerm ? `tip:${plat}:${tipTerm}` : null, () => sdk(plat).tipSearch(tipTerm), { cache: true });
  const suggestions = [...new Set([...(tips.data ?? []).slice(0, 6), q.trim()])].filter(Boolean);

  const hot = useAsync(visited ? `hot:${plat}` : null, () => sdk(plat).hotSearch(), { cache: true });

  const results = usePaged(
    submitted ? `search:${plat}:${submitted}` : null,
    async (page) => {
      const r = await sdk(plat).search(submitted ?? '', page, PAGE_SIZE);
      return { ...r, list: remember(r.list) };
    },
    (m) => m.id,
  );

  return (
    <ScrollView
      keyboardShouldPersistTaps="handled"
      scrollEventThrottle={200}
      onScroll={(e) => submitted && nearBottom(e) && results.loadMore()}
      contentContainerStyle={[styles.inner, { paddingBottom: bottomInset }]}
    >
      <View style={[styles.box, { borderBottomColor: colors.hairStrong }]}>
        <Icon name="search" size={20} ink="inkFaint" />
        <TextInput
          value={q}
          onChangeText={(t) => {
            setQ(t);
            setSubmitted(null);
          }}
          onSubmitEditing={() => submit(q)}
          placeholder="搜索歌曲、歌手、专辑"
          placeholderTextColor={colors.inkFaint}
          selectionColor={colors.accent}
          returnKeyType="search"
          style={[styles.input, { color: colors.inkStrong }]}
        />
        {q ? (
          <Pressable
            onPress={() => {
              setQ('');
              setSubmitted(null);
            }}
            style={styles.clear}
            accessibilityLabel="清空"
          >
            <Icon name="x" size={18} ink="inkFaint" />
          </Pressable>
        ) : null}
      </View>
      <PlatformTabs value={plat} onChange={setPlat} />

      {!q ? (
        <>
          <View style={styles.secHead}>
            <Kicker>热搜</Kicker>
            <Text variant="meta" ink="inkFaint">
              {platName}
            </Text>
          </View>
          {hot.loading ? (
            <Status text="正在加载热搜" busy />
          ) : hot.error ? (
            <Status text="热搜加载失败" onRetry={hot.retry} />
          ) : (
            <View style={styles.hot}>
              {(hot.data ?? []).slice(0, 10).map((t, i) => (
                <Pressable key={`${t}-${i}`} onPress={() => submit(t)} style={[styles.hotItem, { borderBottomColor: colors.hair }]}>
                  <Text variant="number" ink="inkFaint">
                    {String(i + 1).padStart(2, '0')}
                  </Text>
                  <Text variant="song" ink="ink" numberOfLines={1} style={styles.flex}>
                    {t}
                  </Text>
                </Pressable>
              ))}
            </View>
          )}
          <View style={styles.section}>
            <View style={styles.secHead}>
              <Kicker>搜索历史</Kicker>
              {history.length ? (
                <Pressable onPress={clearHistory}>
                  <Text variant="uiSmall" ink="inkMuted">
                    清空
                  </Text>
                </Pressable>
              ) : null}
            </View>
            {history.length ? (
              <View style={styles.hist}>
                {history.map((t) => (
                  <Pressable key={t} onPress={() => submit(t)} style={[styles.chip, { borderColor: colors.hairStrong }]}>
                    <Text variant="ui" ink="inkBody">
                      {t}
                    </Text>
                  </Pressable>
                ))}
              </View>
            ) : (
              <Text variant="ui" ink="inkFaint" style={styles.empty}>
                还没有搜索记录
              </Text>
            )}
          </View>
        </>
      ) : submitted === null ? (
        <View>
          {suggestions.map((t) => (
            <Pressable key={t} onPress={() => submit(t)}>
              <View style={styles.sug}>
                <Icon name="search" size={16} ink="inkFaint" />
                <Text variant="song" ink="inkMuted" numberOfLines={1}>
                  {t}
                </Text>
              </View>
              <Hairline />
            </Pressable>
          ))}
        </View>
      ) : (
        <View>
          <View style={styles.secHead}>
            <Kicker>结果</Kicker>
            <Text variant="meta" ink="inkFaint">
              {platName}
              {results.total ? ` · 共 ${results.total} 首` : ''}
            </Text>
          </View>
          {results.items.map((s, i) => {
            const album = albumOf(s);
            return (
              <SongRow
                key={s.id}
                song={s}
                sub={album ? `${s.singer} · ${album}` : s.singer}
                padded={false}
                showQuality
                last={i === results.items.length - 1}
                onPress={() => playFromList(results.items, i, `搜索：${submitted}`)}
                onMore={() => openSheet({ kind: 'song', songId: s.id })}
              />
            );
          })}
          <PagedStatus
            loading={results.loading}
            error={results.error}
            done={results.done}
            count={results.items.length}
            onRetry={results.retry}
            loadingText="正在搜索"
            emptyText="没有找到相关歌曲"
          />
        </View>
      )}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  inner: { paddingHorizontal: layout.pagePad, paddingTop: 6 },
  box: { flexDirection: 'row', alignItems: 'center', gap: 10, height: 52, marginBottom: 2, borderBottomWidth: 1 },
  input: { flex: 1, height: '100%', padding: 0, fontFamily: fontFamily.zh, fontSize: fontSize.sheetTitle - 1 },
  clear: { width: 32, height: 32, alignItems: 'center', justifyContent: 'center' },
  secHead: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'baseline', marginBottom: space.s },
  hot: { flexDirection: 'row', flexWrap: 'wrap', columnGap: space.l },
  hotItem: { width: '47%', flexGrow: 1, height: 46, flexDirection: 'row', alignItems: 'center', gap: space.m, borderBottomWidth: 1 },
  section: { marginTop: space.xxxl },
  hist: { flexDirection: 'row', flexWrap: 'wrap', gap: space.s, marginTop: space.xs },
  chip: { paddingVertical: space.s, paddingHorizontal: 13, borderWidth: 1, borderRadius: radius.pill },
  empty: { marginTop: space.m },
  sug: { height: 52, flexDirection: 'row', alignItems: 'center', gap: 14 },
});
