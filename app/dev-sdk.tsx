/**
 * 开发页：曲库 SDK 的真机验收（ROADMAP M1："在手机上能搜到歌，并显示歌词，简陋界面即可"）。
 * 入口：radioport://dev-sdk。正式的搜索页接入真实数据后可以删掉。
 * "加密自检"用 tests/fixtures/crypto.json 核对 lx-native 的 Kotlin 实现。
 * "音源自检"（M2）：下载一个音源脚本，在 lx-native 的 QuickJS 沙箱里启动，五个平台各搜一首歌取 320k 链接。
 * "后台定时器"：对比 platform.timer（原生）和 RN 的 setTimeout 在 App 退到后台时是否按时触发。
 */
import { useEffect, useRef, useState } from 'react';
import { ScrollView, StyleSheet, TextInput, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { buildLyric, type LyricLine } from '@/core/lyric/parse';
import { toOldMusicInfo } from '@/core/music/convert';
import { getPlatform } from '@/core/platform';
import { getProvider } from '@/core/sdk/registry';
import { SourceHost, type SourcePlatformInfo } from '@/core/source/host';
import { newSourceInfo } from '@/core/source/script-info';
import { ONLINE_SOURCES, type MusicInfoOnline, type OnlineSource } from '@/core/types/music';
import { ensurePlatform } from '@/platform';
import { createNativeSandbox } from '@/platform/sandbox';
import { runSelfCheck, type CheckResult } from '@/platform/self-check';
import { Hairline, Kicker, Pressable, Text } from '@/ui/components';
import { useTheme } from '@/ui/theme';
import { fontFamily, fontSize, hairline, layout, space } from '@/ui/tokens';

const LABEL: Record<OnlineSource, string> = { kw: '酷我', kg: '酷狗', tx: 'QQ', wy: '网易', mg: '咪咕' };

type Status = { kind: 'idle' } | { kind: 'loading'; what: string } | { kind: 'error'; message: string } | { kind: 'done'; text: string };

const since = (t: number) => `${Date.now() - t}ms`;
const errorText = (e: unknown) => (e instanceof Error ? e.message : String(e));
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

      <SourceCheck />
      <TimerCheck />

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

// ---------------------------------------------------------------- 音源自检

const CHECK_KEYWORD = '晴天 周杰伦';
const CHECK_QUALITY = '320k';
const CHECK_URL_KEY = 'dev.sourceCheckUrl';
const DOWNLOAD_TIMEOUT = 15_000;
const LOG_LINES = 8;

type CheckPhase =
  | { kind: 'idle' }
  | { kind: 'busy'; text: string }
  | { kind: 'failed'; text: string }
  | { kind: 'ready'; text: string; sources: Record<string, SourcePlatformInfo> };

type CheckRow =
  | { source: OnlineSource; kind: 'pending' }
  | { source: OnlineSource; kind: 'ok'; song: string; url: string; searchMs: number; urlMs: number }
  | { source: OnlineSource; kind: 'error'; message: string; ms: number };

function SourceCheck() {
  const { colors } = useTheme();
  const [url, setUrl] = useState(() => {
    ensurePlatform();
    return getPlatform().storage.get(CHECK_URL_KEY) ?? '';
  });
  const [phase, setPhase] = useState<CheckPhase>({ kind: 'idle' });
  const [rows, setRows] = useState<CheckRow[]>([]);
  const [logs, setLogs] = useState<string[]>([]);
  const host = useRef<SourceHost | null>(null);
  const runId = useRef(0);

  useEffect(() => () => host.current?.destroy(), []);

  const start = async () => {
    const link = url.trim();
    if (!link) return;
    ensurePlatform();
    const platform = getPlatform();
    platform.storage.set(CHECK_URL_KEY, link);
    host.current?.destroy();
    host.current = null;
    const run = ++runId.current;
    const alive = () => run === runId.current;
    setRows([]);
    setLogs([]);
    try {
      setPhase({ kind: 'busy', text: '下载脚本中…' });
      const resp = await platform.http.request({ url: link, timeout: DOWNLOAD_TIMEOUT });
      if (resp.statusCode !== 200) throw new Error(`下载失败：HTTP ${resp.statusCode}`);
      const script = String(resp.body);
      const info = newSourceInfo(script);
      if (!alive()) return;

      setPhase({ kind: 'busy', text: `初始化「${info.name}」中…` });
      const h = new SourceHost(createNativeSandbox, info);
      host.current = h;
      h.on('log', (level, message) => {
        if (alive()) setLogs((l) => [...l, `${level}：${message}`].slice(-LOG_LINES));
      });
      const t = Date.now();
      const status = await h.start(script);
      if (!alive()) return;
      if (status.state !== 'ready') {
        setPhase({ kind: 'failed', text: `初始化失败：${status.state === 'failed' ? status.error : '未知原因'} · ${since(t)}` });
        return;
      }
      setPhase({ kind: 'ready', text: `已就绪：${info.name} ${info.version} · 初始化 ${since(t)}`, sources: status.sources });

      setRows(ONLINE_SOURCES.map((source) => ({ source, kind: 'pending' })));
      const update = (row: CheckRow) => {
        if (alive()) setRows((list) => list.map((r) => (r.source === row.source ? row : r)));
      };
      await Promise.all(
        ONLINE_SOURCES.map(async (source) => {
          const t0 = Date.now();
          try {
            if (!status.sources[source]?.actions.includes('musicUrl')) throw new Error('音源不支持这个平台');
            const music = (await getProvider(source).search(CHECK_KEYWORD, 1, 5)).list[0];
            if (!music) throw new Error('没搜到歌');
            const searchMs = Date.now() - t0;
            const t1 = Date.now();
            const songUrl = await h.getMusicUrl(source, toOldMusicInfo(music), CHECK_QUALITY);
            update({ source, kind: 'ok', song: `${music.name} - ${music.singer}`, url: songUrl, searchMs, urlMs: Date.now() - t1 });
          } catch (e) {
            update({ source, kind: 'error', message: errorText(e), ms: Date.now() - t0 });
          }
        }),
      );
    } catch (e) {
      if (alive()) setPhase({ kind: 'failed', text: errorText(e) });
    }
  };

  const busy = phase.kind === 'busy' || rows.some((r) => r.kind === 'pending');

  return (
    <View style={styles.section}>
      <Kicker>音源自检</Kicker>
      <View style={[styles.box, { borderBottomColor: colors.hairStrong }]}>
        <TextInput
          value={url}
          onChangeText={setUrl}
          onSubmitEditing={() => void start()}
          placeholder="音源脚本链接（http 或 https）"
          placeholderTextColor={colors.inkFaint}
          selectionColor={colors.accent}
          autoCapitalize="none"
          autoCorrect={false}
          keyboardType="url"
          returnKeyType="go"
          style={[styles.urlInput, { color: colors.inkStrong }]}
        />
      </View>
      <Pressable onPress={() => void start()} disabled={busy} style={styles.tab}>
        <Text variant="ui" ink={busy ? 'inkFaint' : 'inkMuted'}>
          {busy ? '自检中…' : '开始自检'}
        </Text>
      </Pressable>

      {phase.kind !== 'idle' && (
        <Text variant="meta" ink={phase.kind === 'failed' ? 'accent' : 'inkMuted'}>
          {phase.text}
        </Text>
      )}
      {phase.kind === 'ready' && (
        <View style={styles.checkList}>
          {ONLINE_SOURCES.map((s) => {
            const info = phase.sources[s];
            return (
              <Text key={s} variant="meta" ink={info ? 'inkMuted' : 'inkFaint'}>
                {LABEL[s]} · {info ? info.qualitys.join(' ') || '无音质' : '不支持'}
              </Text>
            );
          })}
        </View>
      )}

      {rows.map((r) => (
        <View key={r.source} style={styles.checkRow}>
          <Text variant="ui" ink="inkStrong">
            {LABEL[r.source]} · {CHECK_QUALITY}
          </Text>
          {r.kind === 'pending' && (
            <Text variant="meta" ink="inkFaint">
              取链中…
            </Text>
          )}
          {r.kind === 'ok' && (
            <>
              <Text variant="meta" ink="inkMuted" numberOfLines={1}>
                {r.song} · 搜索 {r.searchMs}ms · 取链 {r.urlMs}ms
              </Text>
              <Text variant="meta" ink="inkBody" numberOfLines={1} ellipsizeMode="middle">
                {r.url}
              </Text>
            </>
          )}
          {r.kind === 'error' && (
            <Text variant="meta" ink="accent">
              ✕ {r.message} · {r.ms}ms
            </Text>
          )}
        </View>
      ))}

      {logs.length > 0 && (
        <View style={styles.checkList}>
          {logs.map((l, i) => (
            <Text key={`${i}-${l}`} variant="meta" ink="inkFaint" numberOfLines={2}>
              {l}
            </Text>
          ))}
        </View>
      )}
    </View>
  );
}

// ---------------------------------------------------------------- 后台定时器

const TIMER_TEST_MS = 10_000;

/** 点开始后按 Home 回到桌面（不要锁屏，锁屏后 CPU 可能休眠），等 15 秒再回来：原生应约 10000ms，RN 的要等回到前台才触发 */
function TimerCheck() {
  const [text, setText] = useState('');
  const run = () => {
    ensurePlatform();
    const t = Date.now();
    const fired: { native?: number; js?: number } = {};
    const ms = (v?: number) => (v === undefined ? '未触发' : `${v}ms`);
    const show = () => setText(`原生定时器 ${ms(fired.native)} · RN 定时器 ${ms(fired.js)}`);
    getPlatform().timer.setTimeout(() => {
      fired.native = Date.now() - t;
      show();
    }, TIMER_TEST_MS);
    setTimeout(() => {
      fired.js = Date.now() - t;
      show();
    }, TIMER_TEST_MS);
    setText('已开始：按 Home 回到桌面，15 秒后再回来');
  };
  return (
    <View style={styles.section}>
      <Pressable onPress={run} style={styles.tab}>
        <Text variant="ui" ink="inkMuted">
          后台定时器测试（10 秒）
        </Text>
      </Pressable>
      {text ? (
        <Text variant="meta" ink="inkMuted">
          {text}
        </Text>
      ) : null}
    </View>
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
  section: { marginTop: space.xl },
  urlInput: { padding: 0, fontFamily: fontFamily.mono, fontSize: fontSize.ui },
  checkList: { marginTop: space.s, gap: space.xxs },
  checkRow: { paddingTop: space.m, gap: space.xxs },
});
