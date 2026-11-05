/**
 * S2 搜索：文楷输入框、平台切换；空时显示热搜和历史，输入时显示建议，提交后显示结果。
 */
import { useMemo, useState } from 'react';
import { ScrollView, StyleSheet, TextInput, View } from 'react-native';

import { SongRow } from '@/features/common/SongRow';
import { PlatformTabs, PLATFORMS } from '@/features/discover/DiscoverPage';
import { useShell } from '@/features/shell/state';
import { usePlayer } from '@/store/player';
import { sample } from '@/store/sample';
import { Hairline, Icon, Kicker, Pressable, Text } from '@/ui/components';
import { useTheme } from '@/ui/theme';
import { fontSize, fontFamily, layout, radius, space } from '@/ui/tokens';

export function SearchPage({ bottomInset }: { bottomInset: number }) {
  const { colors } = useTheme();
  const [q, setQ] = useState('');
  const [submitted, setSubmitted] = useState(false);
  const [plat, setPlat] = useState('kw');
  const [history, setHistory] = useState<string[]>(sample.search.history);
  const playList = usePlayer((s) => s.playList);
  const openSheet = useShell((s) => s.openSheet);

  const submit = (term: string) => {
    const t = term.trim();
    if (!t) return;
    setQ(t);
    setSubmitted(true);
    setHistory((h) => [t, ...h.filter((x) => x !== t)].slice(0, 20));
  };

  const suggestions = useMemo(() => {
    if (!q || submitted) return [];
    const tips = Object.entries(sample.search.tips)
      .filter(([k]) => q.includes(k) || k.includes(q))
      .flatMap(([, v]) => v);
    const fromSongs = sample.songs.filter((s) => (s.name + s.singer).toLowerCase().includes(q.toLowerCase())).map((s) => s.name);
    const list = [...new Set([...tips, ...fromSongs])].slice(0, 6);
    return list.length ? list : [q];
  }, [q, submitted]);

  const results = useMemo(() => {
    if (!submitted) return [];
    const ql = q.toLowerCase();
    return sample.songs.filter((s) => [s.name, s.singer, s.album].some((f) => f.toLowerCase().includes(ql) || ql.includes(f.toLowerCase())));
  }, [q, submitted]);

  return (
    <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={[styles.inner, { paddingBottom: bottomInset }]}>
      <View style={[styles.box, { borderBottomColor: colors.hairStrong }]}>
        <Icon name="search" size={20} ink="inkFaint" />
        <TextInput
          value={q}
          onChangeText={(t) => {
            setQ(t);
            setSubmitted(false);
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
              setSubmitted(false);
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
              {PLATFORMS.find(([k]) => k === plat)?.[1]}
            </Text>
          </View>
          <View style={styles.hot}>
            {sample.search.hot.map((t, i) => (
              <Pressable key={t} onPress={() => submit(t)} style={[styles.hotItem, { borderBottomColor: colors.hair }]}>
                <Text variant="number" ink="inkFaint">
                  {String(i + 1).padStart(2, '0')}
                </Text>
                <Text variant="song" ink="ink" numberOfLines={1} style={styles.flex}>
                  {t}
                </Text>
              </Pressable>
            ))}
          </View>
          <View style={styles.section}>
            <View style={styles.secHead}>
              <Kicker>搜索历史</Kicker>
              {history.length ? (
                <Pressable onPress={() => setHistory([])}>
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
      ) : !submitted ? (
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
              {PLATFORMS.find(([k]) => k === plat)?.[1]} · 第 1 页
            </Text>
          </View>
          {results.length ? (
            results.map((s, i) => (
              <SongRow
                key={s.id}
                song={s}
                sub={`${s.singer} · ${s.album}`}
                padded={false}
                showQuality
                last={i === results.length - 1}
                onPress={() =>
                  playList(
                    results.map((r) => r.id),
                    i,
                    `搜索：${q}`,
                  )
                }
                onMore={() => openSheet({ kind: 'song', songId: s.id })}
              />
            ))
          ) : (
            <Text variant="ui" ink="inkFaint" style={styles.empty}>
              没有找到相关歌曲
            </Text>
          )}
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
