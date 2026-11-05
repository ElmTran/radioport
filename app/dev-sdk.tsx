/**
 * 开发页：曲库 SDK 的真机验收（ROADMAP M1："在手机上能搜到歌，并显示歌词，简陋界面即可"）。
 * 入口：radioport://dev-sdk。正式的搜索页接入真实数据后可以删掉。
 * "加密自检"用 tests/fixtures/crypto.json 核对 lx-native 的 Kotlin 实现。
 */
import { useEffect, useState } from 'react';
import { ScrollView, StyleSheet, TextInput, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { buildLyric, type LyricLine } from '@/core/lyric/parse';
import { getProvider } from '@/core/sdk/registry';
import { ONLINE_SOURCES, type MusicInfoOnline, type OnlineSource } from '@/core/types/music';
import { ensurePlatform } from '@/platform';
import { runSelfCheck, type CheckResult } from '@/platform/self-check';
import { Hairline, Kicker, Pressable, Text } from '@/ui/components';
import { useTheme } from '@/ui/theme';
import { fontFamily, fontSize, hairline, layout, space } from '@/ui/tokens';

const LABEL: Record<OnlineSource, string> = { kw: '酷我', kg: '酷狗', tx: 'QQ', wy: '网易', mg: '咪咕' };

type Status = { kind: 'idle' } | { kind: 'loading'; what: string } | { kind: 'error'; message: string } | { kind: 'done'; text: string };

const since = (t: number) => `${Date.now() - t}ms`;
const bestQuality = (m: MusicInfoOnline) => m.meta.qualitys[m.meta.qualitys.length - 1]?.type ?? '—';

export default function DevSdk() {
  const insets = useSafeAreaInsets();
  const { colors } = useTheme();
  const [source, setSource] = useState<OnlineSource>('kw');
  const [keyword, setKeyword] = useState('');
  // 热搜按平台存，切换平台时旧的自然不显示，不用在 effect 里清空
  const [hotBySource, setHotBySource] = useState<Partial<Record<OnlineSource, string[]>>>({});
  const hot = hotBySource[source] ?? [];
  const [songs, setSongs] = useState<MusicInfoOnline[]>([]);
  const [lyric, setLyric] = useState<{ music: MusicInfoOnline; lines: LyricLine[]; words: number } | null>(null);
  const [status, setStatus] = useState<Status>({ kind: 'idle' });
  const [checks, setChecks] = useState<CheckResult[] | null>(null);

  useEffect(() => {
    ensurePlatform();
    getProvider(source)
      .hotSearch()
      .then((list) => setHotBySource((h) => ({ ...h, [source]: list.slice(0, 8) })))
      .catch(() => {});
  }, [source]);

  const run = async (what: string, task: () => Promise<string>) => {
    setStatus({ kind: 'loading', what });
    try {
      setStatus({ kind: 'done', text: await task() });
    } catch (e) {
      setStatus({ kind: 'error', message: e instanceof Error ? e.message : String(e) });
    }
  };

  const search = (text: string) => {
    const k = text.trim();
    if (!k) return;
    setKeyword(k);
    setLyric(null);
    void run('搜索', async () => {
      const t = Date.now();
      const page = await getProvider(source).search(k, 1, 20);
      setSongs(page.list);
      return `${page.list.length} 首，共 ${page.total} 首 · ${since(t)}`;
    });
  };

  const openLyric = (music: MusicInfoOnline) =>
    run('歌词', async () => {
      const t = Date.now();
      const info = await getProvider(music.source).getLyric(music);
      const lines = buildLyric(info);
      setLyric({ music, lines, words: lines.filter((l) => l.words?.length).length });
      return `歌词 ${lines.length} 行 · ${since(t)}`;
    });

  return (
    <ScrollView
      keyboardShouldPersistTaps="handled"
      contentContainerStyle={{ paddingTop: insets.top + space.xxl, paddingBottom: insets.bottom + space.xxxl, paddingHorizontal: layout.pagePad }}
    >
      <Kicker>开发 · 曲库 SDK</Kicker>

      <Pressable
        onPress={() => {
          ensurePlatform();
          setChecks(checks ? null : runSelfCheck());
        }}
        style={styles.tab}
      >
        <Text variant="ui" ink="inkMuted">
          {checks ? '收起自检' : '加密自检'}
        </Text>
      </Pressable>
      {checks && (
        <View>
          <Text variant="meta" ink={checks.every((c) => c.ok) ? 'inkMuted' : 'accent'}>
            通过 {checks.filter((c) => c.ok).length} / {checks.length}
          </Text>
          {checks
            .filter((c) => !c.ok)
            .map((c) => (
              <Text key={c.name} variant="meta" ink="accent">
                ✕ {c.name}：{c.detail}
              </Text>
            ))}
        </View>
      )}

      <View style={styles.tabs}>
        {ONLINE_SOURCES.map((s) => (
          <Pressable key={s} onPress={() => setSource(s)} style={styles.tab}>
            <Text variant="tab" ink={s === source ? 'inkStrong' : 'inkFaint'}>
              {LABEL[s]}
            </Text>
          </Pressable>
        ))}
      </View>

      <View style={[styles.box, { borderBottomColor: colors.hairStrong }]}>
        <TextInput
          value={keyword}
          onChangeText={setKeyword}
          onSubmitEditing={() => search(keyword)}
          placeholder="搜索歌曲、歌手"
          placeholderTextColor={colors.inkFaint}
          selectionColor={colors.accent}
          returnKeyType="search"
          style={[styles.input, { color: colors.inkStrong }]}
        />
      </View>

      {hot.length > 0 && !songs.length && (
        <View style={styles.chips}>
          {hot.map((h) => (
            <Pressable key={h} onPress={() => search(h)} style={styles.chip}>
              <Text variant="uiSmall" ink="inkMuted">
                {h}
              </Text>
            </Pressable>
          ))}
        </View>
      )}

      <Text variant="meta" ink={status.kind === 'error' ? 'accent' : 'inkFaint'} style={styles.status}>
        {status.kind === 'loading' ? `${status.what}中…` : status.kind === 'error' ? `出错：${status.message}` : status.kind === 'done' ? status.text : ' '}
      </Text>

      {lyric ? (
        <View>
          <Pressable onPress={() => setLyric(null)} style={styles.back}>
            <Text variant="ui" ink="inkMuted">
              ← 返回列表
            </Text>
          </Pressable>
          <Text variant="song" ink="inkStrong">
            {lyric.music.name}
          </Text>
          <Text variant="meta" ink="inkFaint" style={styles.lyricMeta}>
            {lyric.music.singer} · 逐字 {lyric.words} 行
          </Text>
          {lyric.lines.map((l, i) => (
            <View key={`${l.time}-${i}`} style={styles.lyricLine}>
              <Text variant="body" ink="inkBody">
                {l.text}
              </Text>
              {l.translation ? (
                <Text variant="uiSmall" ink="inkFaint">
                  {l.translation}
                </Text>
              ) : null}
            </View>
          ))}
        </View>
      ) : (
        songs.map((m) => (
          <Pressable key={m.id} onPress={() => void openLyric(m)} style={styles.row}>
            <Text variant="song" ink="inkStrong" numberOfLines={1}>
              {m.name}
            </Text>
            <Text variant="meta" ink="inkFaint" numberOfLines={1}>
              {m.singer} · {m.meta.albumName || '—'} · {m.interval ?? '--:--'} · {bestQuality(m)}
            </Text>
            <Hairline style={styles.rowLine} />
          </Pressable>
        ))
      )}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  tabs: { flexDirection: 'row', gap: layout.tabGap, marginTop: space.l },
  tab: { paddingVertical: space.s },
  box: { marginTop: space.l, paddingVertical: space.m, borderBottomWidth: hairline },
  input: { padding: 0, fontFamily: fontFamily.zh, fontSize: fontSize.song },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: space.s, marginTop: space.l },
  chip: { paddingVertical: space.xs, paddingRight: space.m },
  status: { marginTop: space.l, marginBottom: space.s },
  back: { paddingVertical: space.s, marginBottom: space.m },
  lyricMeta: { marginTop: space.xs, marginBottom: space.l },
  lyricLine: { paddingVertical: space.xs },
  row: { paddingTop: space.m, gap: space.xs },
  rowLine: { marginTop: space.m },
});
