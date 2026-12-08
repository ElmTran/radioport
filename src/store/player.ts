/**
 * 播放状态（界面层）。
 *
 * 流程：选歌 → 记最近播放 → 播放器已经完整缓存这一首、又有缓存的链接时直接播 →
 * 否则取链（失败时换源）→ 交给原生播放器（src/player，契约见 types.ts）。歌词和封面同时取。
 *
 * 原生只播"当前这一首"。队列、播放模式、取链都在这里；通知栏、锁屏、耳机的上一首 / 下一首
 * 以 remote 事件交回来，和界面上的按钮走同一条路（skip）。
 *
 * 规则：
 * - 进度不进 store，走 Reanimated shared value，见 progress.ts。
 * - 播放流程里不用 JS 定时器：Android 上 App 在后台时 JS 定时器不走。播完切歌靠播放器的 ended 事件，
 *   定期保存位置靠数 progress 事件。
 * - 切歌规则见 core/player/logic.ts 的 step。"上一首"在这首已经播了超过 3 秒时回到开头
 *   （PREV_RESTARTS_AFTER_MS），通知栏和耳机的上一首也一样。
 * - 失败处理见 logic.ts 的 onFailure：播放失败先绕过链接缓存重新取链一次（音源取不到时 online.ts 会换源），
 *   还不行就跳到下一首并提示原因；连续 3 首失败或音源说"请求过多"时停下。
 * - 会话（队列、当前曲、模式、进度）存在 MMKV，启动时恢复但不自动播放；第一次按播放时从存的位置开始。
 */
import { useEffect } from 'react';
import { AppState } from 'react-native';
import { create } from 'zustand';

import { isTrialClip, MIN_LISTEN_MS } from '@/core/cloud/policy';
import { buildLyric, type LyricLine } from '@/core/lyric/parse';
import { isTooManyRequests, type UrlSource } from '@/core/music/online';
import { getPlatform } from '@/core/platform';
import {
  cachedQualities,
  initialFailure,
  insertNext,
  isSuspiciousCache,
  MAX_CONSECUTIVE_FAILURES,
  move as moveItem,
  moveTo,
  onFailure,
  onPlaying,
  parseSession,
  peekNext,
  peekPrev,
  PLAY_MODES,
  removeAt,
  serializeQueue,
  serializeState,
  step,
  trackCacheKey,
  type FailureCause,
  type PlayMode,
  type Queue,
} from '@/core/player/logic';
import { isOnline, type MusicInfo, type MusicInfoOnline, type OnlineSource, type Quality } from '@/core/types/music';
import { ensurePlatform } from '@/platform';
import { engine } from '@/player/engine';
import type { EngineEvent, EngineStatus, EngineTrack } from '@/player/types';

import { considerCloudArchive, initCloud, lookupCloudTrack, notifyCloudNotFound, onCloudForeground } from './cloud';
import { recordPlay } from './library';
import { lastDuration, lastPosition, parseInterval, setDuration, setRunning, syncProgress, useProgressClock } from './progress';
import { currentUrlSource, library, onlineMusic } from './services';
import { useSettings, qualityOf } from './settings';
import { albumOf, coverOf, getSong, isMusicInfo, remember, useCovers } from './songs';

export type { PlayMode };
export type PlayState = 'idle' | 'loading' | 'playing' | 'paused';

/**
 * 加载阶段，mini 条和播放页据此显示"正在取链 / 正在换源 / 正在缓冲"。
 * fallback 的 to 为空表示还在其他平台搜这首歌；refresh 是播放失败后重新取链。
 */
export type LoadPhase =
  | { kind: 'fetch' }
  | { kind: 'fallback'; from: string; to?: string }
  | { kind: 'refresh' }
  | { kind: 'buffer' }
  | null;

export type Toast = { id: number; text: string; sub?: string } | null;

export type LyricState = { songId: string; status: 'loading' | 'ready' | 'none'; lines: LyricLine[] } | null;

type PlayerStore = {
  queue: string[];
  queueName: string;
  index: number;
  /** 随机模式的播放历史（队列下标），"上一首"按它回退 */
  played: number[];
  /** 手动按下一首会切到的下标，随机模式下是预先抽好的；null 表示没有下一首。界面用来显示相邻的封面 */
  upNext: number | null;
  /** 手动按上一首会切到的下标；null 表示没有或无法预知 */
  upPrev: number | null;
  state: PlayState;
  phase: LoadPhase;
  mode: PlayMode;
  /** 这首实际用的音质；还没取到链接时为 null */
  quality: Quality | null;
  /** 换源成功时，链接实际来自哪个平台 */
  via: OnlineSource | null;
  /** 本次播放是否直接命中 R2 云端音频 */
  fromCloud: boolean;
  lyric: LyricState;
  toast: Toast;

  current(): MusicInfo | null;
  playList(songs: MusicInfo[], index: number, name: string): void;
  toggle(): void;
  seek(ms: number): void;
  /**
   * 上一首 / 下一首（按钮、通知栏、耳机）。上一首在这首播了超过 3 秒时回到开头；
   * 左右滑封面切歌时传 restart: false，总是真的换一首。
   */
  skip(dir: 1 | -1, opts?: { restart?: boolean }): void;
  jump(index: number): void;
  playNext(song: MusicInfo): void;
  remove(index: number): void;
  move(from: number, to: number): void;
  /** 换源：队列里的这首换成另一个版本。换的是当前这一首时，从头播放新版本 */
  swap(oldId: string, next: MusicInfo): void;
  /**
   * 播放页手动切音质：按这个音质重新取链，从当前位置接着播。
   * 取不到时不报错，直接落到音源支持的低一档音质（和自动选择一致）。
   */
  setQuality(quality: Quality): void;
  cycleMode(): void;
  showToast(text: string, sub?: string): void;
};

export const MODE_LABEL: Record<PlayMode, string> = {
  'list-loop': '列表循环',
  'single-loop': '单曲循环',
  random: '随机播放',
  sequence: '顺序播放',
};
export const SOURCE_NAME: Record<string, string> = { kw: '酷我', kg: '酷狗', tx: 'QQ音乐', wy: '网易云', mg: '咪咕', local: '本地' };
export const QUALITY_LABEL: Record<string, string> = {
  '128k': '128K',
  '192k': '192K',
  '320k': '320K',
  flac: 'FLAC',
  flac24bit: 'FLAC 24BIT',
  spatial: '空间音频',
  atmos: '杜比全景声',
  atmos_plus: '杜比全景声＋',
  hires: 'Hi-Res',
  master: '母带',
};

const QUEUE_KEY = 'player.queue';
const STATE_KEY = 'player.state';
/** 播放中每走这么多就存一次位置；暂停、切到后台时也存 */
const SAVE_EVERY_MS = 5000;

let toastSeq = 0;
/** 每次切歌（或重新取链）加一，晚到的取链、歌词、封面结果对不上就丢掉 */
let loadSeq = 0;
let failure = initialFailure();
type LoadedTrack = {
  id: string;
  canonicalId: string;
  cacheKey: string;
  quality: Quality;
  url: string;
  fromCloud: boolean;
  fromLocalCache: boolean;
  expectedDurationMs: number;
  actualDurationMs: number;
  listenedMs: number;
  lastProgressPosMs: number | null;
  cachedFull: boolean;
  archiveSent: boolean;
  archiveInFlight: boolean;
  trialDetected: boolean;
};

/** 交给播放器的那一首。只认这首的事件；null 表示播放器里没有可用的当前曲（还没加载、正在取链、出错了） */
let loaded: LoadedTrack | null = null;
let lastSavedPos = 0;
let started = false;
/**
 * engine.load 还没返回时用户做的暂停和拖动。load 带着 autoplay 和 startMs，
 * 原生那边可能在这些操作之后才生效，把它们盖掉，所以 load 返回后再补一次。
 */
let pendingLoad: { token: number; paused: boolean; seekTo: number | null } | null = null;

const message = (e: unknown) => (e instanceof Error ? e.message : String(e));
const get = (): PlayerStore => usePlayer.getState();
const set = (patch: Partial<PlayerStore>): void => usePlayer.setState(patch);
const isCurrent = (token: number) => token === loadSeq;
const currentId = () => get().queue[get().index];
const isLoaded = () => !!loaded && loaded.id === currentId();
const queueOf = (s: PlayerStore = get()): Queue<string> => ({ items: s.queue, index: s.index, played: s.played });

function storage() {
  ensurePlatform();
  return getPlatform().storage;
}

/** 播放器的同步方法出错时（比如原生模块还没接上）提示一下，不让整个流程断掉 */
function call(fn: () => void): void {
  try {
    fn();
  } catch (e) {
    ensurePlatform();
    getPlatform().log('warn', '播放器调用失败', e);
    get().showToast('播放器出错了', message(e));
  }
}

/**
 * 不播了（失败太多、没有音源）：让播放器也放下手里的那首。
 * 不然它还拿着上一首（换歌时只是暂停了），在通知栏按播放会响起和界面对不上的歌。
 */
function halt(): void {
  loaded = null;
  setRunning(false);
  call(() => engine.stop());
  set({ state: 'paused', phase: null });
  saveState();
}

/** 相邻两首。随机模式下 upNext 每次重新抽 */
function neighbors(q: Queue<string>, mode: PlayMode): Pick<PlayerStore, 'upNext' | 'upPrev'> {
  return { upNext: peekNext(q, mode), upPrev: peekPrev(q, mode) };
}

/** 编辑队列后：原来的下一首还在队列里就保留（比如"下一首播放"插进来的），否则重新算 */
function neighborsAfterEdit(q: Queue<string>, mode: PlayMode, before: PlayerStore): Pick<PlayerStore, 'upNext' | 'upPrev'> {
  const n = neighbors(q, mode);
  const id = before.upNext === null ? undefined : before.queue[before.upNext];
  const kept = id === undefined ? -1 : q.items.indexOf(id);
  return kept >= 0 && kept !== q.index ? { ...n, upNext: kept } : n;
}

// ---------------------------------------------------------------- 会话

function saveState(): void {
  const { queue, index, mode } = get();
  const id = queue[index];
  if (!id) return;
  lastSavedPos = lastPosition();
  storage().set(STATE_KEY, serializeState({ id, index, mode, positionMs: lastSavedPos, durationMs: lastDuration() }));
}

function saveQueue(): void {
  const { queue, queueName } = get();
  const songs = queue.map(getSong).filter((s): s is MusicInfo => !!s);
  storage().set(QUEUE_KEY, serializeQueue(queueName, songs));
  saveState();
}

/** 恢复上次的队列、当前曲和进度，停在暂停状态 */
function restore(): void {
  if (get().state !== 'idle') return;
  const kv = storage();
  const s = parseSession(kv.get(QUEUE_KEY), kv.get(STATE_KEY), isMusicInfo);
  if (!s) return;
  const song = s.items[s.index];
  if (!song) return;
  remember(s.items);
  const q: Queue<string> = { items: s.items.map((x) => x.id), index: s.index, played: [] };
  set({ queue: q.items, queueName: s.name, index: s.index, mode: s.mode, played: [], ...neighbors(q, s.mode), state: 'paused', phase: null });
  setDuration(s.durationMs || parseInterval(song.interval));
  syncProgress(s.positionMs);
  lastSavedPos = s.positionMs;
  loadExtras(song);
}

// ---------------------------------------------------------------- 歌词、封面

/** 歌词按歌曲认：取消取链、重新取链都不影响已经在取的歌词 */
function loadLyric(song: MusicInfoOnline): void {
  set({ lyric: { songId: song.id, status: 'loading', lines: [] } });
  const stillWanted = () => get().lyric?.songId === song.id && currentId() === song.id;
  onlineMusic()
    .getLyric(song)
    .then(
      (r) => {
        if (!stillWanted()) return;
        const lines = buildLyric(r.lyric);
        set({ lyric: { songId: song.id, status: lines.length ? 'ready' : 'none', lines } });
      },
      () => stillWanted() && set({ lyric: { songId: song.id, status: 'none', lines: [] } }),
    );
}

/** 多数平台列表里不带封面，播放时才取。晚于 load 到达时补给通知栏和锁屏 */
function loadCover(song: MusicInfoOnline): void {
  if (song.meta.picUrl || useCovers.getState().urls[song.id]) return;
  onlineMusic()
    .getPic(song)
    .then(
      (r) => {
        useCovers.getState().put(song.id, r.url);
        if (loaded?.id === song.id) engine.updateMetadata(song.id, { artwork: r.url });
      },
      () => {},
    );
}

function loadExtras(song: MusicInfo): void {
  if (!isOnline(song)) {
    set({ lyric: { songId: song.id, status: 'none', lines: [] } });
    return;
  }
  loadLyric(song);
  loadCover(song);
}

// ---------------------------------------------------------------- 取链、加载

type Resolved = {
  url: string;
  quality: Quality;
  via: OnlineSource | null;
  canonicalId: string;
  fromCloud: boolean;
  fromLocalCache: boolean;
};

/**
 * L1 本地缓存：播放器已经完整缓存这一首时直接播，不用等音源（没存旧链接时走 radioport-cache://）。
 *
 * 命中时再核对一下缓存音频的时长：平台有时会先塞一段试听片段或广告，播放器照样把它完整缓存，
 * 这条脏缓存会一直命中，换什么源都播的是它。发现时长明显不对就删掉，当作没缓存，继续走 L2 / L3。
 */
async function cachedTrack(song: MusicInfoOnline, source: UrlSource | null, forcedQuality?: Quality): Promise<Resolved | null> {
  const expectedDurationMs = parseInterval(song.interval);
  const qualities = forcedQuality
    ? [forcedQuality]
    : cachedQualities(qualityOf(useSettings.getState().quality, song.source), song.meta._qualitys, source?.qualities(song.source));
  for (const quality of qualities) {
    const key = trackCacheKey(song.id, quality);
    if (!(await engine.isCached(key).catch(() => false))) continue;
    const actualDurationMs = await engine
      .getCachedInfo(key)
      .then((info) => info.durationMs ?? 0)
      .catch(() => 0);
    if (isSuspiciousCache(actualDurationMs, expectedDurationMs)) {
      getPlatform().log('warn', '本地缓存时长不对，删掉重新取链', song.id, quality, actualDurationMs, expectedDurationMs);
      await engine.removeCached(key).catch(() => {});
      library().cacheDelete('url', key);
      continue;
    }
    const url = library().cacheGet('url', key) ?? `radioport-cache://${key}`;
    return { url, quality, via: null, canonicalId: song.id, fromCloud: false, fromLocalCache: true };
  }
  return null;
}

/**
 * 三级解析（L1 本地缓存 → L2 R2 云端 → L3 第三方音源）。返回 null 表示没有可用的音源。
 *
 * forcedQuality：用户在播放页手动指定了音质。这时跳过 L2（云端只有固定音质的一份），
 * L1 也只看这个音质，取链直接按这个音质要；自动往下落仍会发生（音源不支持时）。
 */
async function resolveUrl(song: MusicInfo, token: number, refresh: boolean, forcedQuality?: Quality): Promise<Resolved | null> {
  if (!isOnline(song)) throw new Error('本地歌曲还不能播放');
  const source = currentUrlSource();
  if (!refresh) {
    const localHit = await cachedTrack(song, source, forcedQuality);
    if (localHit) return localHit;
    if (!forcedQuality) {
      const cloudHit = lookupCloudTrack(song.id);
      if (cloudHit) {
        return {
          url: cloudHit.url,
          quality: cloudHit.quality,
          via: null,
          canonicalId: cloudHit.canonicalId,
          fromCloud: true,
          fromLocalCache: false,
        };
      }
    }
  }
  if (!source) return null;
  const r = await onlineMusic().getMusicUrl(song, {
    refresh,
    quality: forcedQuality,
    onFallback: (candidate) => isCurrent(token) && set({ phase: { kind: 'fallback', from: song.source, to: candidate?.source } }),
  });
  return {
    url: r.url,
    quality: r.quality,
    via: r.music.source === song.source ? null : r.music.source,
    canonicalId: r.music.id,
    fromCloud: false,
    fromLocalCache: false,
  };
}

function trackOf(song: MusicInfo, url: string, cacheKey: string): EngineTrack {
  const album = albumOf(song);
  return {
    id: song.id,
    url,
    title: song.name,
    artist: song.singer,
    album: album || undefined,
    artwork: coverOf(song, useCovers.getState().urls[song.id]) ?? undefined,
    durationMs: parseInterval(song.interval) || undefined,
    cacheKey,
  };
}

async function fetchAndLoad(song: MusicInfo, token: number, refresh: boolean, forcedQuality?: Quality): Promise<void> {
  let r: Resolved | null;
  try {
    r = await resolveUrl(song, token, refresh, forcedQuality);
  } catch (e) {
    if (isCurrent(token)) fail(song, 'url', message(e), isTooManyRequests(e));
    return;
  }
  if (!isCurrent(token)) return;
  if (!r) {
    halt();
    get().showToast('还没有可用的音源', '在「设置 · 音源」里导入一个');
    return;
  }

  const cacheKey = trackCacheKey(song.id, r.quality);
  const expectedDurationMs = parseInterval(song.interval);
  loaded = {
    id: song.id,
    canonicalId: r.canonicalId,
    cacheKey,
    quality: r.quality,
    url: r.url,
    fromCloud: r.fromCloud,
    fromLocalCache: r.fromLocalCache,
    expectedDurationMs,
    actualDurationMs: expectedDurationMs,
    listenedMs: 0,
    lastProgressPosMs: null,
    cachedFull: r.fromLocalCache,
    archiveSent: false,
    archiveInFlight: false,
    trialDetected: false,
  };
  seekGuard = null;
  set({ quality: r.quality, via: r.via, fromCloud: r.fromCloud, phase: { kind: 'buffer' } });
  if (r.via) {
    get().showToast(`已从${SOURCE_NAME[r.via] ?? r.via}获取`, `${SOURCE_NAME[song.source] ?? song.source}取链失败，已自动换源`);
  }
  const pending = { token, paused: false, seekTo: null as number | null };
  pendingLoad = pending;
  try {
    // 起点读当前位置：取链期间用户可能拖过进度
    await engine.load(trackOf(song, r.url, cacheKey), { autoplay: true, startMs: Math.round(lastPosition()) });
  } catch (e) {
    if (pendingLoad === pending) pendingLoad = null;
    if (!isCurrent(token) || loaded?.id !== song.id) return;
    loaded = null;
    fail(song, 'playback', message(e));
    return;
  }
  if (pendingLoad === pending) pendingLoad = null;
  if (!isCurrent(token) || loaded?.id !== song.id) return;
  if (pending.seekTo !== null) call(() => engine.seekTo(pending.seekTo!));
  if (pending.paused) call(() => engine.pause());
}

/**
 * 开始播放队列里的第 index 首。
 * - refresh：播放失败后重新取链。绕过链接缓存，从出错的位置接着播，不重新记最近播放、不重新取歌词
 * - resume：界面上已经是这一首（恢复的会话第一次播放、停下后再按播放），保留歌词、时长和相邻的歌
 * - afterEnded：上一首是自然播完的，不用再暂停它
 */
function start(
  index: number,
  { startMs = 0, refresh = false, resume = false, afterEnded = false, quality }: { startMs?: number; refresh?: boolean; resume?: boolean; afterEnded?: boolean; quality?: Quality } = {},
): void {
  const token = ++loadSeq;
  pendingLoad = null;
  const s = get();
  const song = getSong(s.queue[index]);
  if (!song) return;
  // 换歌时先停掉上一首，别在取链的这段时间里还响着。不用 stop()：它会撤掉通知，后台时可能被系统杀掉
  if (loaded && loaded.id !== song.id && !afterEnded) call(() => engine.pause());
  loaded = null;
  setRunning(false);

  if (refresh) {
    set({ state: 'loading', phase: { kind: 'refresh' } });
  } else if (resume && index === s.index) {
    set({ state: 'loading', phase: { kind: 'fetch' }, quality: null, via: null, fromCloud: false });
    if (!lastDuration()) setDuration(parseInterval(song.interval));
    syncProgress(startMs);
    recordPlay(song);
    if (get().lyric?.songId !== song.id) loadExtras(song);
  } else {
    set({ index, ...neighbors(queueOf({ ...s, index }), s.mode), state: 'loading', phase: { kind: 'fetch' }, quality: null, via: null, fromCloud: false, lyric: null });
    setDuration(parseInterval(song.interval));
    syncProgress(startMs);
    recordPlay(song);
    loadExtras(song);
  }
  saveState();
  void fetchAndLoad(song, token, refresh, quality);
}

// ---------------------------------------------------------------- 失败、切歌

function fail(song: MusicInfo, cause: FailureCause, reason: string, tooManyRequests = false): void {
  const d = onFailure(failure, { cause, tooManyRequests });
  failure = d.state;
  if (d.step === 'refresh') {
    start(get().index, { refresh: true });
    return;
  }
  if (d.step === 'stop') {
    halt();
    get().showToast(
      '播放已停止',
      d.why === 'too-many-requests' ? `音源请求过多，稍后再试：${reason}` : `连续 ${MAX_CONSECUTIVE_FAILURES} 首都没能播放：${reason}`,
    );
    return;
  }
  // 跳过时单曲循环也要往前走，不然会一直重试同一首
  const s = get();
  const r = step(queueOf(s), s.mode === 'single-loop' ? 'list-loop' : s.mode, 1, { auto: true, upNext: s.upNext });
  if (r.kind === 'play') {
    get().showToast(`「${song.name}」播放失败，已跳过`, reason);
    set({ played: r.queue.played });
    start(r.queue.index);
  } else if (r.kind === 'restart') {
    // 队列里只有这一首：再试一次，连续失败计数照样累加
    get().showToast(`「${song.name}」播放失败，正在重试`, reason);
    start(s.index);
  } else {
    // 顺序播放的最后一首：没有下一首可跳
    halt();
    get().showToast(`「${song.name}」播放失败`, reason);
  }
}

/**
 * 当前这首回到开头。auto 为 true 是单曲循环播完了：播放器停在末尾，要再叫一次 play；
 * 手动按上一首时保持原来的播放 / 暂停状态。
 */
function restart(auto: boolean): void {
  if (isLoaded()) {
    get().seek(0);
    if (auto) call(() => engine.play());
    return;
  }
  // 播放器里还没有这一首（恢复的会话还没播过、出错停下了、正在取链）：把起点改成开头
  syncProgress(0);
  saveState();
}

/** auto：播完自然切换；否则是用户（或通知栏、耳机）按了上一首 / 下一首 */
function advance(dir: 1 | -1, auto: boolean, allowRestart = true): void {
  const s = get();
  const r = step(queueOf(s), s.mode, dir, { auto, positionMs: allowRestart ? lastPosition() : 0, upNext: s.upNext });
  switch (r.kind) {
    case 'none':
      get().showToast('已经是最后一首了');
      return;
    case 'stop':
      // 顺序播放播完了：停在这一首的开头
      if (isLoaded()) {
        call(() => engine.pause());
        call(() => engine.seekTo(0));
      }
      setRunning(false);
      syncProgress(0);
      set({ state: 'paused', phase: null });
      saveState();
      return;
    case 'restart':
      restart(auto);
      return;
    case 'play':
      set({ played: r.queue.played });
      start(r.queue.index, { afterEnded: auto });
  }
}

// ---------------------------------------------------------------- 播放器事件

function onState(status: EngineStatus, playing: boolean): void {
  const s = get();
  if (playing) {
    failure = onPlaying();
    setRunning(true);
    if (s.state !== 'playing' || s.phase) set({ state: 'playing', phase: null });
    return;
  }
  setRunning(false);
  if (status === 'buffering') {
    if (s.state === 'playing' || s.state === 'loading') set({ state: 'loading', phase: { kind: 'buffer' } });
  } else if (status === 'ready') {
    // 暂停：可能是 JS 叫的，也可能是通知栏、来电、拔耳机（音频焦点由原生处理）
    if (s.state !== 'paused') {
      set({ state: 'paused', phase: null });
      saveState();
    }
  }
  // idle、ended、error 由各自的事件处理
}

function playbackReason(e: Extract<EngineEvent, { type: 'error' }>): string {
  const status = e.httpStatus;
  if (status === 403 || status === 404 || status === 410) return `链接已失效（HTTP ${status}）`;
  if (status) return `播放失败（HTTP ${status}）`;
  return e.message || e.code;
}

/** seek 之后这段时间里，离目标太远的进度事件当作旧的丢掉；收到一个对得上的就解除 */
const SEEK_GUARD_MS = 1500;
const SEEK_NEAR_MS = 1500;
let seekGuard: { target: number; until: number } | null = null;

function staleAfterSeek(position: number): boolean {
  if (!seekGuard) return false;
  if (Date.now() > seekGuard.until || Math.abs(position - seekGuard.target) <= SEEK_NEAR_MS) {
    seekGuard = null;
    return false;
  }
  return true;
}

/** 满足完整缓存、非试听且未提交过时，通知云端转存服务评估入队 */
function tryArchiveLoaded(completedNaturally: boolean): void {
  const cur = loaded;
  if (!cur || cur.fromCloud || cur.archiveSent || cur.archiveInFlight || cur.trialDetected) return;
  if (!cur.cachedFull && !completedNaturally) return;
  cur.archiveInFlight = true;
  void considerCloudArchive({
    songId: cur.id,
    canonicalId: cur.canonicalId,
    cacheKey: cur.cacheKey,
    quality: cur.quality,
    url: cur.url,
    actualDurationMs: cur.actualDurationMs,
    expectedIntervalMs: cur.expectedDurationMs,
    listenedMs: cur.listenedMs,
    completedNaturally,
  }).then((res) => {
    cur.archiveInFlight = false;
    // 若仅因收听时长未满被拒，保留重试机会，等听到 20 秒或播完再触发
    if (res.enqueued || res.reason !== 'insufficient-listen') cur.archiveSent = true;
  });
}

function onEngineEvent(e: EngineEvent): void {
  if (e.type === 'remote') {
    get().skip(e.action === 'next' ? 1 : -1);
    return;
  }
  if (!loaded || e.id !== loaded.id) return;
  switch (e.type) {
    case 'progress':
      // seek 之前发出、还在路上的进度事件带着旧位置，会把进度条拽回去再跳回来
      if (staleAfterSeek(e.positionMs)) return;
      if (e.durationMs > 0) loaded.actualDurationMs = e.durationMs;
      if (loaded.lastProgressPosMs !== null) {
        const delta = e.positionMs - loaded.lastProgressPosMs;
        // 正常推进窗口内的增量才计入有效收听时长，过滤拖动进度条
        if (delta > 0 && delta <= 2000) loaded.listenedMs += delta;
      }
      loaded.lastProgressPosMs = e.positionMs;
      if (!loaded.fromCloud && !loaded.trialDetected && isTrialClip(loaded.actualDurationMs, loaded.expectedDurationMs)) {
        loaded.trialDetected = true;
      }
      if (loaded.cachedFull && !loaded.archiveSent && !loaded.trialDetected && loaded.listenedMs >= MIN_LISTEN_MS) {
        tryArchiveLoaded(false);
      }
      syncProgress(e.positionMs, e.durationMs);
      if (Math.abs(e.positionMs - lastSavedPos) >= SAVE_EVERY_MS) saveState();
      return;
    case 'cached':
      if (e.cacheKey === loaded.cacheKey) {
        // 试听片段、广告也会被完整缓存；标记出来，不当作"整首已缓存"，也不转存
        if (isSuspiciousCache(loaded.actualDurationMs, loaded.expectedDurationMs)) {
          loaded.trialDetected = true;
          getPlatform().log('warn', '整首缓存下来却是个片段，删掉', loaded.id, loaded.actualDurationMs, loaded.expectedDurationMs);
          void engine.removeCached(loaded.cacheKey).catch(() => {});
          library().cacheDelete('url', loaded.cacheKey);
          return;
        }
        loaded.cachedFull = true;
        tryArchiveLoaded(false);
      }
      return;
    case 'state':
      onState(e.status, e.playing);
      return;
    case 'ended':
      tryArchiveLoaded(true);
      setRunning(false);
      advance(1, true);
      return;
    case 'error': {
      const song = getSong(loaded.id);
      if (loaded.fromCloud && e.httpStatus === 404) {
        notifyCloudNotFound(loaded.id);
      }
      loaded = null;
      setRunning(false);
      if (song) fail(song, 'playback', playbackReason(e), e.httpStatus === 429 || isTooManyRequests(e.message));
    }
  }
}

/** 启动时调用一次：接上播放器事件，应用缓存上限，恢复会话，切到后台时保存位置 */
export function initPlayer(): void {
  if (started) return;
  started = true;
  ensurePlatform();
  // 每一步单独兜住：原生模块出错不能让整个界面起不来
  const attempt = (what: string, fn: () => void) => {
    try {
      fn();
    } catch (e) {
      getPlatform().log('error', what, e);
    }
  };
  attempt('接播放器事件失败', () => engine.addListener(onEngineEvent));
  attempt('设置缓存上限失败', () => engine.setCacheLimit(useSettings.getState().cacheLimit));
  attempt('初始化云端转存失败', initCloud);
  attempt('恢复播放会话失败', restore);
  AppState.addEventListener('change', (next) => {
    if (next !== 'active') saveState();
    else onCloudForeground();
  });
}

/** 在根布局挂一次：进度时钟 + 播放器初始化 */
export function usePlayerRuntime(): void {
  useProgressClock();
  useEffect(() => initPlayer(), []);
}

// ---------------------------------------------------------------- store

export const usePlayer = create<PlayerStore>(() => ({
  queue: [],
  queueName: '',
  index: 0,
  played: [],
  upNext: null,
  upPrev: null,
  state: 'idle',
  phase: null,
  mode: 'list-loop',
  quality: null,
  via: null,
  fromCloud: false,
  lyric: null,
  toast: null,

  current() {
    const { queue, index, state } = get();
    if (state === 'idle') return null;
    return getSong(queue[index]) ?? null;
  },

  playList(songs, index, name) {
    const target = songs[index];
    if (!target) return;
    remember(songs);
    failure = initialFailure();
    const before = get();
    const same = before.state !== 'idle' && before.queue[before.index] === target.id;
    const items = songs.map((x) => x.id);
    set({ queue: items, queueName: name, played: [] });
    if (same) {
      // 点的就是正在放的这首：换成新的队列，不打断播放
      set({ index, ...neighbors({ items, index, played: [] }, before.mode) });
      saveQueue();
      if (before.state === 'paused') get().toggle();
      return;
    }
    saveQueue();
    start(index);
  },

  toggle() {
    const s = get();
    if (s.state === 'idle' || !currentId()) return;
    const has = isLoaded();
    if (s.state === 'playing' || (s.state === 'loading' && has)) {
      if (has) call(() => engine.pause());
      if (pendingLoad) pendingLoad.paused = true;
      setRunning(false);
      set({ state: 'paused', phase: null });
      saveState();
      return;
    }
    // 正在取链时按下：取消，停在这一首。再按播放时重新取（多半命中链接缓存）
    if (s.state === 'loading') {
      ++loadSeq;
      set({ state: 'paused', phase: null });
      saveState();
      return;
    }
    failure = initialFailure();
    if (has) {
      call(() => engine.play());
      if (pendingLoad) pendingLoad.paused = false;
      set({ state: 'playing' });
      return;
    }
    // 恢复的会话、没有音源、出错停下：从当前位置重新开始
    start(s.index, { startMs: lastPosition(), resume: true });
  },

  seek(ms) {
    const d = lastDuration();
    const target = Math.max(0, d > 0 ? Math.min(ms, d) : ms);
    seekGuard = { target, until: Date.now() + SEEK_GUARD_MS };
    syncProgress(target);
    if (isLoaded()) call(() => engine.seekTo(Math.round(target)));
    if (pendingLoad) pendingLoad.seekTo = Math.round(target);
    saveState();
  },

  skip(dir, opts) {
    const s = get();
    if (s.state === 'idle' || !s.queue.length) return;
    failure = initialFailure();
    advance(dir, false, opts?.restart ?? true);
  },

  jump(i) {
    const s = get();
    if (!getSong(s.queue[i])) return;
    if (i === s.index && s.state !== 'idle') {
      if (s.state === 'paused') get().toggle();
      return;
    }
    failure = initialFailure();
    set({ played: moveTo(queueOf(s), i, s.mode).played });
    start(i);
  },

  playNext(song) {
    remember([song]);
    const s = get();
    if (s.state === 'idle' || !s.queue.length) {
      get().playList([song], 0, '下一首播放');
      return;
    }
    if (song.id === s.queue[s.index]) return;
    const q = insertNext(queueOf(s), song.id, (a, b) => a === b);
    // 随机模式下也让它真的是下一首
    set({ queue: q.items, index: q.index, played: q.played, ...neighbors(q, s.mode), upNext: q.index + 1 });
    saveQueue();
    get().showToast('已添加到下一首播放');
  },

  remove(i) {
    const s = get();
    if (s.queue.length <= 1) return;
    const q = removeAt(queueOf(s), i);
    if (q.items === s.queue) return;
    set({ queue: q.items, index: q.index, played: q.played, ...neighborsAfterEdit(q, s.mode, s) });
    saveQueue();
  },

  move(from, to) {
    const s = get();
    const q = moveItem(queueOf(s), from, to);
    if (q.items === s.queue) return;
    set({ queue: q.items, index: q.index, played: q.played, ...neighborsAfterEdit(q, s.mode, s) });
    saveQueue();
  },

  swap(oldId, next) {
    remember([next]);
    const s = get();
    if (!s.queue.includes(oldId)) return;
    const queue = s.queue.map((id) => (id === oldId ? next.id : id));
    set({ queue });
    saveQueue();
    if (s.state === 'idle' || s.queue[s.index] !== oldId) return;
    failure = initialFailure();
    start(s.index);
  },

  setQuality(quality) {
    const s = get();
    if (s.state === 'idle' || !currentId()) return;
    const from = lastPosition();
    failure = initialFailure();
    // 把手动选的音质也记成这个平台的首选，下次播这个平台的歌默认就用它
    const song = getSong(s.queue[s.index]);
    if (song && isOnline(song)) {
      const settings = useSettings.getState();
      settings.update({ quality: { ...settings.quality, [song.source]: quality } });
    }
    // resume：界面上还是这一首，不清歌词和时长；从当前位置接着播
    start(s.index, { resume: true, startMs: from, quality });
  },

  cycleMode() {
    const s = get();
    const mode = PLAY_MODES[(PLAY_MODES.indexOf(s.mode) + 1) % PLAY_MODES.length] ?? 'list-loop';
    set({ mode, ...neighbors(queueOf(s), mode) });
    saveState();
    get().showToast(MODE_LABEL[mode]);
  },

  showToast(text, sub) {
    set({ toast: { id: ++toastSeq, text, sub } });
  },
}));

export function useCurrentSong(): MusicInfo | null {
  return usePlayer((s) => (s.state === 'idle' ? null : (getSong(s.queue[s.index]) ?? null)));
}

/** 相邻的一首（切歌时露出的封面），和真正会切到的一致 */
export function useNeighbor(dir: 1 | -1): MusicInfo | null {
  return usePlayer((s) => {
    const i = dir === 1 ? s.upNext : s.upPrev;
    return i === null ? null : (getSong(s.queue[i]) ?? null);
  });
}
