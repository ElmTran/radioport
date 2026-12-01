/**
 * 开发页：原生播放器（modules/radioport-player）的真机验收。
 * 入口：radioport://dev-player。正式的播放页接上 store 之后可以删掉。
 *
 * 通知栏、锁屏、耳机的上一首 / 下一首只发 remote 事件；这里收到后在两首样例之间切换，
 * 用来确认事件在后台也能回到 JS、JS 调 load 后通知栏会换成新的一首。
 */
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { ScrollView, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { engine } from '@/player/engine';
import type { EngineEvent, EngineStatus, EngineTrack } from '@/player/types';
import { Hairline, Kicker, Pressable, Text } from '@/ui/components';
import { layout, space } from '@/ui/tokens';

const SAMPLES: EngineTrack[] = [
  {
    id: 'dev_soundhelix_1',
    url: 'https://www.soundhelix.com/examples/mp3/SoundHelix-Song-1.mp3',
    title: '样例一',
    artist: 'SoundHelix',
    // 先给一个平台时长，播放器拿到真实时长前通知栏进度条用它
    durationMs: 372_000,
    cacheKey: 'dev_soundhelix_1_128k',
  },
  {
    id: 'dev_soundhelix_2',
    // 故意用 http：服务器 301 到 https，用来验证跨协议跳转
    url: 'http://www.soundhelix.com/examples/mp3/SoundHelix-Song-2.mp3',
    title: '样例二',
    artist: 'SoundHelix',
    cacheKey: 'dev_soundhelix_2_128k',
  },
];

/** 会返回 403 的链接，模拟链接过期 */
const EXPIRED: EngineTrack = {
  id: 'dev_expired',
  url: 'https://httpbin.org/status/403',
  title: '过期链接',
  artist: '测试',
};

/** 晚到的封面（302 跳到图片 CDN） */
const LATE_ARTWORK = 'https://picsum.photos/seed/radioport/600';

const LOG_SIZE = 20;
const SEEK_STEP_MS = 30_000;
const MB = 1024 * 1024;
/** 比一首样例（约 9 MB）还小：改完缓存大小应该马上降到这个以下 */
const SMALL_LIMIT = 5 * MB;
const DEFAULT_LIMIT = 1024 * MB;

const STATUS: Record<EngineStatus, string> = {
  idle: '空闲',
  buffering: '缓冲中',
  ready: '就绪',
  ended: '播完',
  error: '出错',
};

const clock = (ms: number) => {
  const s = Math.max(0, Math.floor(ms / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
};

const describe = (e: EngineEvent): string => {
  switch (e.type) {
    case 'state':
      return `状态 ${STATUS[e.status]}${e.playing ? ' · 出声' : ''} · ${e.id}`;
    case 'progress':
      return `进度 ${clock(e.positionMs)} / ${clock(e.durationMs)} · 缓冲到 ${clock(e.bufferedMs)}`;
    case 'ended':
      return `播完 · ${e.id}`;
    case 'error':
      return `出错 ${e.code}${e.httpStatus ? ` · HTTP ${e.httpStatus}` : ''} · ${e.message}`;
    case 'remote':
      return e.action === 'next' ? '遥控：下一首' : '遥控：上一首';
    case 'cached':
      return `已完整缓存 · ${e.cacheKey} · ${Math.round(e.size / 1024)} KB`;
  }
};

type Progress = Extract<EngineEvent, { type: 'progress' }>;
type State = Extract<EngineEvent, { type: 'state' }>;

export default function DevPlayer() {
  const insets = useSafeAreaInsets();
  const [log, setLog] = useState<{ key: number; at: string; text: string }[]>([]);
  const [logProgress, setLogProgress] = useState(false);
  const [state, setState] = useState<State | null>(null);
  const [progress, setProgress] = useState<Progress | null>(null);
  const [remote, setRemote] = useState({ next: 0, previous: 0 });
  const [cache, setCache] = useState('点“刷新”查看');
  const [limit, setLimit] = useState(DEFAULT_LIMIT);
  const sample = useRef(0);
  const seq = useRef(0);
  const logProgressRef = useRef(logProgress);

  useEffect(() => {
    logProgressRef.current = logProgress;
  }, [logProgress]);

  const push = useCallback((text: string) => {
    const at = new Date().toTimeString().slice(0, 8);
    seq.current += 1;
    const key = seq.current;
    setLog((l) => [{ key, at, text }, ...l].slice(0, LOG_SIZE));
  }, []);

  const refreshCache = useCallback(
    async (note?: string) => {
      try {
        const bytes = await engine.getCacheSize();
        const full = await engine.isCached(SAMPLES[0]!.cacheKey!);
        setCache(`${(bytes / MB).toFixed(1)} MB · 样例一${full ? '已完整缓存' : '未完整缓存'}`);
        if (note) push(note);
      } catch (e) {
        push(`缓存查询失败：${e instanceof Error ? e.message : String(e)}`);
      }
    },
    [push],
  );

  const loadSample = useCallback(
    (i: number, opts?: { autoplay?: boolean; startMs?: number }) => {
      sample.current = i;
      const track = SAMPLES[i]!;
      push(`加载 ${track.title}${opts?.autoplay === false ? `（不播放，从 ${clock(opts.startMs ?? 0)} 开始）` : ''}`);
      void engine.load(track, opts);
    },
    [push],
  );

  useEffect(() => {
    const off = engine.addListener((e) => {
      if (e.type === 'progress') {
        setProgress(e);
        if (!logProgressRef.current) return;
      }
      push(describe(e));
      if (e.type === 'state') setState(e);
      if (e.type === 'remote') {
        setRemote((r) => ({ ...r, [e.action]: r[e.action] + 1 }));
        // 两首样例来回切；JS 决定下一首是谁，这里就是“另一首”
        loadSample(sample.current === 0 ? 1 : 0);
      }
    });
    return off;
  }, [push, loadSample]);

  const current = state ? (SAMPLES.find((s) => s.id === state.id) ?? (state.id === EXPIRED.id ? EXPIRED : null)) : null;

  return (
    <ScrollView
      contentContainerStyle={{ paddingTop: insets.top + space.xxl, paddingBottom: insets.bottom + space.xxxl, paddingHorizontal: layout.pagePad }}
    >
      <Kicker>开发 · 播放器</Kicker>

      <View style={styles.block}>
        <Text variant="song" ink="inkStrong">
          {current?.title ?? '没有在播'}
        </Text>
        <Text variant="meta" ink="inkFaint">
          {state ? `${STATUS[state.status]}${state.playing ? ' · 出声' : ''}` : STATUS.idle}
          {progress ? ` · ${clock(progress.positionMs)} / ${clock(progress.durationMs)} · 缓冲到 ${clock(progress.bufferedMs)}` : ''}
        </Text>
        <Text variant="meta" ink="inkFaint">
          遥控 下一首 {remote.next} 次 · 上一首 {remote.previous} 次
        </Text>
      </View>

      <Section title="播放">
        <Button label="加载并播放样例一" onPress={() => loadSample(0)} />
        <Button label="恢复会话：样例二，不播放，从 1:00 开始" onPress={() => loadSample(1, { autoplay: false, startMs: 60_000 })} />
        <Row>
          <Button label="播放" onPress={() => engine.play()} />
          <Button label="暂停" onPress={() => engine.pause()} />
          <Button
            label="快进 30 秒"
            onPress={() => engine.seekTo((progress?.positionMs ?? 0) + SEEK_STEP_MS)}
          />
          <Button label="停止" onPress={() => engine.stop()} />
        </Row>
        <Button
          label="补封面和专辑（updateMetadata）"
          onPress={() => {
            const id = state?.id ?? SAMPLES[sample.current]!.id;
            push(`补封面 · ${id}`);
            engine.updateMetadata(id, { artwork: LATE_ARTWORK, album: '晚到的专辑名' });
          }}
        />
        <Button
          label="加载 403 链接（看 error 事件的 httpStatus）"
          onPress={() => {
            push('加载过期链接');
            void engine.load(EXPIRED);
          }}
        />
      </Section>

      <Section title="缓存">
        <Text variant="meta" ink="inkMuted">
          {cache} · 上限 {Math.round(limit / MB)} MB
        </Text>
        <Row>
          <Button label="刷新" onPress={() => void refreshCache()} />
          <Button
            label="清空缓存"
            onPress={() => {
              void engine.clearCache().then(() => refreshCache('已清空缓存'));
            }}
          />
          <Button
            label={limit === DEFAULT_LIMIT ? '上限改为 5 MB' : '上限改回 1 GB'}
            onPress={() => {
              const next = limit === DEFAULT_LIMIT ? SMALL_LIMIT : DEFAULT_LIMIT;
              setLimit(next);
              engine.setCacheLimit(next);
              push(`缓存上限 ${Math.round(next / MB)} MB，点“刷新”看大小`);
            }}
          />
        </Row>
      </Section>

      <Section title="事件">
        <Button label={logProgress ? '日志不记进度' : '日志也记进度'} onPress={() => setLogProgress((v) => !v)} />
        {log.map((l) => (
          <View key={l.key} style={styles.logLine}>
            <Text variant="meta" ink="inkFaint">
              {l.at}
            </Text>
            <Text variant="uiSmall" ink="inkBody">
              {l.text}
            </Text>
          </View>
        ))}
      </Section>
    </ScrollView>
  );
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <View style={styles.section}>
      <Hairline />
      <Text variant="tab" ink="inkStrong" style={styles.sectionTitle}>
        {title}
      </Text>
      {children}
    </View>
  );
}

function Row({ children }: { children: ReactNode }) {
  return <View style={styles.row}>{children}</View>;
}

function Button({ label, onPress }: { label: string; onPress: () => void }) {
  return (
    <Pressable onPress={onPress} style={styles.button}>
      <Text variant="ui" ink="accent">
        {label}
      </Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  block: { marginTop: space.l, gap: space.xs },
  section: { marginTop: space.xl },
  sectionTitle: { marginTop: space.l, marginBottom: space.s },
  row: { flexDirection: 'row', flexWrap: 'wrap', columnGap: space.l },
  button: { paddingVertical: space.s },
  logLine: { paddingVertical: space.xs, gap: space.xxs },
});
