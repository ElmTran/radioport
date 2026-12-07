/**
 * store/player.ts 接上播放器之后的流程：取链 → load、进度、四种模式的切歌、通知栏切歌、
 * 失败策略、会话恢复。原生播放器、取链服务、存储都是假的（tests/support/player-harness.ts）。
 */
import { beforeEach, describe, expect, it, jest } from '@jest/globals';

import type { MusicInfo } from '@/core/types/music';

import { harness, resetHarness, settle, song, type Harness } from '../support/player-harness';

jest.mock('react-native', () => ({
  AppState: {
    addEventListener: (_type: string, fn: (s: string) => void) => {
      const { harness: h } = jest.requireActual<typeof import('../support/player-harness')>('../support/player-harness');
      h().appState.push(fn);
      return { remove() {} };
    },
  },
}));

jest.mock('react-native-reanimated', () => ({
  makeMutable: <T,>(value: T) => ({ value }),
  useFrameCallback: () => ({ setActive() {} }),
}));

jest.mock('@/platform', () => ({
  ensurePlatform: () => {
    const { setPlatform } = jest.requireActual<typeof import('@/core/platform')>('@/core/platform');
    const { harness: h } = jest.requireActual<typeof import('../support/player-harness')>('../support/player-harness');
    setPlatform(h().platform);
  },
}));

jest.mock('@/player/engine', () => {
  const { harness: h } = jest.requireActual<typeof import('../support/player-harness')>('../support/player-harness');
  return {
    get engine() {
      return h().engine;
    },
  };
});

jest.mock('@/store/services', () => {
  const { harness: h } = jest.requireActual<typeof import('../support/player-harness')>('../support/player-harness');
  return {
    currentUrlSource: () => h().source,
    onlineMusic: () => h().online,
    library: () => ({
      cacheGet: (kind: string, key: string) => h().cache.get(`${kind}:${key}`),
      cacheDelete: (kind: string, key: string) => void h().cache.delete(`${kind}:${key}`),
    }),
  };
});

jest.mock('@/store/library', () => {
  const { harness: h } = jest.requireActual<typeof import('../support/player-harness')>('../support/player-harness');
  return { recordPlay: (s: MusicInfo) => h().recorded.push(s.id) };
});

jest.mock('@/store/cloud', () => {
  const { harness: h } = jest.requireActual<typeof import('../support/player-harness')>('../support/player-harness');
  return {
    initCloud: () => {},
    onCloudForeground: () => void h().cloudForeground++,
    lookupCloudTrack: (songId: string) => h().cloudLookup.get(songId) ?? null,
    notifyCloudNotFound: (songId: string) => void h().cloudNotFound.push(songId),
    considerCloudArchive: async (req: import('@/core/cloud').ArchiveRequest) => {
      h().cloudArchiveCalls.push(req);
      return h().cloudArchiveResult(req);
    },
  };
});

type PlayerModule = typeof import('@/store/player');
type ProgressModule = typeof import('@/store/progress');

let P: PlayerModule;
let progress: ProgressModule;
let h: Harness;

/** 重新加载 store（模块里有切歌计数等状态），模拟一次 App 启动 */
function boot({ keepStorage = false } = {}) {
  h = resetHarness({ keepStorage });
  jest.isolateModules(() => {
    P = require('@/store/player') as PlayerModule;
    progress = require('@/store/progress') as ProgressModule;
  });
  P.initPlayer();
}

const store = () => P.usePlayer.getState();
const songs = [song(1), song(2), song(3), song(4)];

/** 播放 songs 里的第 i 首，并让播放器报告开始出声 */
async function playAt(i: number) {
  store().playList(songs, i, '测试歌单');
  await settle();
  h.engine.playing(songs[i]!.id);
}

beforeEach(() => boot());

describe('取链 → 播放', () => {
  it('取到链接后交给播放器：带歌曲信息和 `${id}_${音质}` 缓存 key，自动播放', async () => {
    store().playList(songs, 1, '测试歌单');
    expect(store()).toMatchObject({ state: 'loading', phase: { kind: 'fetch' }, index: 1 });
    await settle();
    expect(h.engine.loads).toHaveLength(1);
    expect(h.engine.loads[0]).toMatchObject({
      track: { id: 'kw_2', title: '歌2', artist: '歌手', album: '专辑', durationMs: 180_000, cacheKey: 'kw_2_320k' },
      opts: { autoplay: true, startMs: 0 },
    });
    expect(store()).toMatchObject({ state: 'loading', phase: { kind: 'buffer' }, quality: '320k' });
    h.engine.playing('kw_2');
    expect(store()).toMatchObject({ state: 'playing', phase: null });
    expect(h.recorded).toEqual(['kw_2']);
  });

  it('没有音源时提示去导入，不假装播放', async () => {
    h.source = null;
    store().playList(songs, 0, '测试歌单');
    await settle();
    expect(h.engine.loads).toHaveLength(0);
    expect(store().state).toBe('paused');
    expect(store().toast).toMatchObject({ text: '还没有可用的音源' });
    expect(store().toast?.sub).toContain('音源');
  });

  it('播放器已经缓存好、又有缓存的链接时直接播，不等音源（没有音源也行）', async () => {
    h.source = null;
    h.engine.cached.add('kw_1_320k');
    h.cache.set('url:kw_1_320k', 'http://cached');
    store().playList(songs, 0, '测试歌单');
    await settle();
    expect(h.urlCalls).toEqual([]);
    expect(h.engine.loads[0]?.track).toMatchObject({ url: 'http://cached', cacheKey: 'kw_1_320k' });
  });

  it('只有链接缓存、播放器没缓存时照常取链', async () => {
    h.cache.set('url:kw_1_320k', 'http://cached');
    store().playList(songs, 0, '测试歌单');
    await settle();
    expect(h.urlCalls).toEqual([{ id: 'kw_1', refresh: false }]);
  });

  it('换源成功时提示，并记下链接来自哪个平台', async () => {
    h.urls = (s) => ({ url: 'http://kg', quality: '320k', music: { ...s, source: 'kg' } as typeof s, fromCache: false });
    store().playList(songs, 0, '测试歌单');
    await settle();
    expect(store().via).toBe('kg');
    expect(store().toast).toMatchObject({ text: '已从酷狗获取' });
  });

  it('封面晚到时补给通知栏', async () => {
    let resolve!: (v: { url: string }) => void;
    h.online.getPic = () => new Promise((r) => (resolve = r));
    store().playList(songs, 0, '测试歌单');
    await settle();
    resolve({ url: 'http://pic' });
    await settle();
    expect(h.engine.calls).toContain('meta kw_1 http://pic');
  });

  it('换歌时先暂停上一首，再去取下一首的链接', async () => {
    await playAt(0);
    h.urls = () => new Error('不会返回');
    let release!: () => void;
    h.online.getMusicUrl = () => new Promise((_, reject) => (release = () => reject(new Error('x'))));
    store().skip(1);
    expect(h.engine.transport()).toEqual(['load kw_1@0', 'pause']);
    await settle();
    release();
  });
});

describe('load 还没返回时的操作', () => {
  it('暂停和拖动在 load 返回后再补一次，不被 autoplay、startMs 盖掉', async () => {
    let finish!: () => void;
    h.engine.load = async (track, opts) => {
      h.engine.loads.push({ track, opts });
      h.engine.calls.push(`load ${track.id}@${opts?.startMs ?? 0}`);
      await new Promise<void>((r) => (finish = r));
    };
    store().playList(songs, 0, '测试歌单');
    await settle();
    expect(store().phase).toEqual({ kind: 'buffer' });
    store().seek(20_000);
    store().toggle();
    expect(store().state).toBe('paused');
    finish();
    await settle();
    expect(h.engine.transport()).toEqual(['load kw_1@0', 'seek 20000', 'pause', 'seek 20000', 'pause']);
  });

  it('恢复的会话第一次播放时不重新取歌词', async () => {
    await playAt(1);
    boot({ keepStorage: true });
    await settle();
    // restore 时取过一次（假的取链服务没有歌词，状态是 none）
    expect(store().lyric).toMatchObject({ songId: 'kw_2', status: 'none' });
    const getLyric = jest.fn(h.online.getLyric);
    h.online.getLyric = getLyric;
    store().toggle();
    await settle();
    expect(getLyric).not.toHaveBeenCalled();
    expect(store().lyric).toMatchObject({ songId: 'kw_2', status: 'none' });
    expect(h.engine.loads[0]?.track.id).toBe('kw_2');
  });
});

describe('进度', () => {
  it('progress 事件写进度和时长；别的歌的事件丢掉', async () => {
    await playAt(0);
    h.engine.emit({ type: 'progress', id: 'kw_1', positionMs: 12_000, durationMs: 200_000, bufferedMs: 0 });
    expect(progress.lastPosition()).toBe(12_000);
    expect(progress.lastDuration()).toBe(200_000);
    h.engine.emit({ type: 'progress', id: 'kw_9', positionMs: 99_000, durationMs: 1, bufferedMs: 0 });
    expect(progress.lastPosition()).toBe(12_000);
  });

  it('播放器还不知道时长（0）时保留平台给的时长', async () => {
    await playAt(0);
    h.engine.emit({ type: 'progress', id: 'kw_1', positionMs: 1000, durationMs: 0, bufferedMs: 0 });
    expect(progress.lastDuration()).toBe(180_000);
  });

  it('只在出声时开时钟', async () => {
    store().playList(songs, 0, '测试歌单');
    await settle();
    expect(progress.running.value).toBe(0);
    h.engine.playing('kw_1');
    expect(progress.running.value).toBe(1);
    h.engine.emit({ type: 'state', id: 'kw_1', status: 'buffering', playing: false });
    expect(progress.running.value).toBe(0);
    expect(store()).toMatchObject({ state: 'loading', phase: { kind: 'buffer' } });
  });

  it('拖动进度交给播放器；超出时长的截到末尾', async () => {
    await playAt(0);
    store().seek(30_000);
    store().seek(999_999);
    expect(h.engine.transport().slice(-2)).toEqual(['seek 30000', 'seek 180000']);
    expect(progress.lastPosition()).toBe(180_000);
  });

  it('拖动进度后，还在路上的旧进度事件不会把位置拽回去', async () => {
    await playAt(0);
    h.engine.emit({ type: 'progress', id: 'kw_1', positionMs: 10_000, durationMs: 180_000, bufferedMs: 0 });
    store().seek(90_000);
    h.engine.emit({ type: 'progress', id: 'kw_1', positionMs: 10_250, durationMs: 180_000, bufferedMs: 0 });
    expect(progress.lastPosition()).toBe(90_000);
    // 播放器跟上以后照常校正
    h.engine.emit({ type: 'progress', id: 'kw_1', positionMs: 90_300, durationMs: 180_000, bufferedMs: 0 });
    expect(progress.lastPosition()).toBe(90_300);
    h.engine.emit({ type: 'progress', id: 'kw_1', positionMs: 10_500, durationMs: 180_000, bufferedMs: 0 });
    expect(progress.lastPosition()).toBe(10_500);
  });

  it('暂停、继续都走播放器；通知栏暂停（播放器自己停）也同步回来', async () => {
    await playAt(0);
    store().toggle();
    expect(store().state).toBe('paused');
    store().toggle();
    expect(store().state).toBe('playing');
    expect(h.engine.transport().slice(-2)).toEqual(['pause', 'play']);
    h.engine.paused('kw_1');
    expect(store().state).toBe('paused');
  });
});

describe('播放模式和切歌', () => {
  const ended = (id: string) => h.engine.emit({ type: 'ended', id });

  it('列表循环：播完下一首，最后一首播完回到第一首', async () => {
    await playAt(3);
    ended('kw_4');
    await settle();
    expect(store().index).toBe(0);
    expect(h.engine.loads.at(-1)?.track.id).toBe('kw_1');
  });

  it('单曲循环：播完从头再播，不重新取链；手动下一首照常前进', async () => {
    await playAt(1);
    store().cycleMode();
    expect(store().mode).toBe('single-loop');
    ended('kw_2');
    await settle();
    expect(h.engine.transport().slice(-2)).toEqual(['seek 0', 'play']);
    expect(h.urlCalls).toHaveLength(1);
    store().skip(1);
    await settle();
    expect(store().index).toBe(2);
  });

  it('顺序播放：最后一首播完停在开头；在最后一首按下一首只提示', async () => {
    await playAt(3);
    for (let i = 0; i < 3; i++) store().cycleMode();
    expect(store().mode).toBe('sequence');
    store().skip(1);
    expect(store().toast).toMatchObject({ text: '已经是最后一首了' });
    ended('kw_4');
    await settle();
    expect(store()).toMatchObject({ state: 'paused', index: 3 });
    expect(h.engine.transport().slice(-2)).toEqual(['pause', 'seek 0']);
    expect(progress.lastPosition()).toBe(0);
  });

  it('随机：下一首就是界面上提前显示的那首', async () => {
    await playAt(0);
    store().cycleMode();
    store().cycleMode();
    expect(store().mode).toBe('random');
    for (let i = 0; i < 5; i++) {
      const up = store().upNext;
      expect(up).not.toBeNull();
      expect(up).not.toBe(store().index);
      ended(h.engine.loads.at(-1)!.track.id);
      await settle();
      expect(store().index).toBe(up);
      h.engine.playing(songs[up!]!.id);
    }
  });

  it('上一首：播放超过 3 秒回到开头，否则切到上一首', async () => {
    await playAt(2);
    h.engine.emit({ type: 'progress', id: 'kw_3', positionMs: 3500, durationMs: 180_000, bufferedMs: 0 });
    store().skip(-1);
    expect(h.engine.transport().at(-1)).toBe('seek 0');
    expect(store().index).toBe(2);
    h.engine.emit({ type: 'progress', id: 'kw_3', positionMs: 1000, durationMs: 180_000, bufferedMs: 0 });
    store().skip(-1);
    await settle();
    expect(store().index).toBe(1);
  });

  it('滑动切歌不回到开头，总是换一首', async () => {
    await playAt(2);
    h.engine.emit({ type: 'progress', id: 'kw_3', positionMs: 60_000, durationMs: 180_000, bufferedMs: 0 });
    store().skip(-1, { restart: false });
    await settle();
    expect(store().index).toBe(1);
  });

  it('通知栏、锁屏、耳机的上一首 / 下一首和按钮一样', async () => {
    await playAt(1);
    h.engine.emit({ type: 'remote', action: 'next' });
    await settle();
    expect(store().index).toBe(2);
    h.engine.playing('kw_3');
    h.engine.emit({ type: 'progress', id: 'kw_3', positionMs: 10_000, durationMs: 180_000, bufferedMs: 0 });
    h.engine.emit({ type: 'remote', action: 'previous' });
    expect(h.engine.transport().at(-1)).toBe('seek 0');
    h.engine.emit({ type: 'remote', action: 'previous' });
    await settle();
    expect(store().index).toBe(1);
  });

  it('"下一首播放"在随机模式下也真的是下一首', async () => {
    await playAt(0);
    store().cycleMode();
    store().cycleMode();
    const extra = song(9);
    store().playNext(extra);
    expect(store().queue[store().upNext!]).toBe('kw_9');
    ended('kw_1');
    await settle();
    expect(h.engine.loads.at(-1)?.track.id).toBe('kw_9');
  });

  it('换一个歌单，点同一位置的另一首：时长和相邻的歌按新歌算', async () => {
    await playAt(1);
    h.engine.emit({ type: 'progress', id: 'kw_2', positionMs: 1000, durationMs: 200_000, bufferedMs: 0 });
    const other = [song(7), { ...song(8), interval: '04:00' }, song(9)];
    store().playList(other, 1, '另一个歌单');
    await settle();
    expect(progress.lastDuration()).toBe(240_000);
    expect(progress.lastPosition()).toBe(0);
    expect(store()).toMatchObject({ upNext: 2, upPrev: 0 });
    expect(h.engine.loads.at(-1)?.track.id).toBe('kw_8');
  });

  it('点正在放的这首：换成新的队列，不重新加载', async () => {
    await playAt(1);
    store().playList([song(7), songs[1]!], 1, '另一个歌单');
    await settle();
    expect(h.engine.loads).toHaveLength(1);
    expect(store()).toMatchObject({ queueName: '另一个歌单', index: 1, queue: ['kw_7', 'kw_2'], state: 'playing' });
  });
});

describe('失败策略', () => {
  const error = (id: string, httpStatus = 403) => h.engine.emit({ type: 'error', id, code: 'io', message: 'Response code: 403', httpStatus });

  it('播放失败：绕过链接缓存重新取一次，从出错的位置接着播', async () => {
    await playAt(0);
    h.engine.emit({ type: 'progress', id: 'kw_1', positionMs: 42_000, durationMs: 180_000, bufferedMs: 0 });
    error('kw_1');
    expect(store()).toMatchObject({ state: 'loading', phase: { kind: 'refresh' } });
    await settle();
    expect(h.urlCalls).toEqual([
      { id: 'kw_1', refresh: false },
      { id: 'kw_1', refresh: true },
    ]);
    expect(h.engine.loads.at(-1)?.opts).toEqual({ autoplay: true, startMs: 42_000 });
    expect(h.recorded).toEqual(['kw_1']);
  });

  it('刷新后还是播不了：提示原因并跳到下一首', async () => {
    await playAt(0);
    error('kw_1');
    await settle();
    error('kw_1', 404);
    await settle();
    expect(store().toast).toMatchObject({ text: '「歌1」播放失败，已跳过', sub: '链接已失效（HTTP 404）' });
    expect(store().index).toBe(1);
    expect(h.engine.loads.at(-1)?.track.id).toBe('kw_2');
  });

  it('取链失败（音源和换源都不行）直接跳过', async () => {
    h.urls = (s) => (s.id === 'kw_1' ? new Error('换源失败') : { url: 'http://ok', quality: '320k', music: s, fromCache: false });
    store().playList(songs, 0, '测试歌单');
    await settle();
    expect(store().toast).toMatchObject({ text: '「歌1」播放失败，已跳过', sub: '换源失败' });
    expect(h.engine.loads.map((l) => l.track.id)).toEqual(['kw_2']);
  });

  it('连续 3 首失败后停下，不再往下跳', async () => {
    h.urls = () => new Error('取链失败');
    store().playList(songs, 0, '测试歌单');
    await settle();
    expect(h.urlCalls.map((c) => c.id)).toEqual(['kw_1', 'kw_2', 'kw_3']);
    expect(store()).toMatchObject({ state: 'paused', index: 2 });
    expect(store().toast).toMatchObject({ text: '播放已停止' });
    expect(store().toast?.sub).toContain('连续 3 首');
  });

  it('中间有一首正常出声，连续失败计数清零', async () => {
    h.urls = (s) => (s.id === 'kw_2' ? { url: 'http://ok', quality: '320k', music: s, fromCache: false } : new Error('取链失败'));
    store().playList(songs, 0, '测试歌单');
    await settle();
    expect(store().index).toBe(1);
    h.engine.playing('kw_2');
    h.engine.emit({ type: 'ended', id: 'kw_2' });
    await settle();
    // kw_3、kw_4、kw_1 连续失败才停
    expect(h.urlCalls.map((c) => c.id)).toEqual(['kw_1', 'kw_2', 'kw_3', 'kw_4', 'kw_1']);
    expect(store().state).toBe('paused');
  });

  it('音源说"请求过多"时立即停下', async () => {
    h.urls = () => new Error('请求过多，请稍后再试');
    store().playList(songs, 0, '测试歌单');
    await settle();
    expect(h.urlCalls).toHaveLength(1);
    expect(store()).toMatchObject({ state: 'paused', index: 0 });
    expect(store().toast?.sub).toContain('请求过多');
  });

  it('播放器 load 抛错也算播放失败', async () => {
    h.engine.loadError = new Error('解码器不可用');
    store().playList(songs, 0, '测试歌单');
    await settle();
    // 刷新一次，再跳过；之后每首都失败，第 3 首停下
    expect(h.engine.loads.map((l) => l.track.id)).toEqual(['kw_1', 'kw_1', 'kw_2', 'kw_2', 'kw_3', 'kw_3']);
    expect(store().toast).toMatchObject({ text: '播放已停止' });
  });

  it('停下后按播放重新开始，计数也重新算', async () => {
    h.urls = () => new Error('取链失败');
    store().playList(songs, 0, '测试歌单');
    await settle();
    h.urls = (s) => ({ url: 'http://ok', quality: '320k', music: s, fromCache: false });
    store().toggle();
    await settle();
    expect(h.engine.loads.at(-1)?.track.id).toBe('kw_3');
  });
});

describe('会话恢复', () => {
  it('杀掉再打开：恢复队列、当前曲、模式和进度，停在暂停，不加载播放器', async () => {
    await playAt(2);
    store().cycleMode();
    h.engine.emit({ type: 'progress', id: 'kw_3', positionMs: 65_000, durationMs: 200_000, bufferedMs: 0 });

    boot({ keepStorage: true });
    expect(store()).toMatchObject({ queue: songs.map((s) => s.id), queueName: '测试歌单', index: 2, mode: 'single-loop', state: 'paused' });
    expect(store().current()?.name).toBe('歌3');
    expect(progress.lastPosition()).toBe(65_000);
    expect(progress.lastDuration()).toBe(200_000);
    expect(h.engine.loads).toHaveLength(0);
    expect(h.engine.cacheLimit).toBeGreaterThan(0);

    // 第一次按播放：取链，从存的位置开始自动播放
    store().toggle();
    await settle();
    expect(h.engine.loads[0]).toMatchObject({ track: { id: 'kw_3' }, opts: { autoplay: true, startMs: 65_000 } });
  });

  it('播放中每走 5 秒存一次位置，不是每个事件都存', async () => {
    await playAt(0);
    const at = (ms: number) => h.engine.emit({ type: 'progress', id: 'kw_1', positionMs: ms, durationMs: 180_000, bufferedMs: 0 });
    const saved = () => JSON.parse(h.platform.storage.get('player.state') ?? '{}').positionMs;
    at(1000);
    at(4000);
    expect(saved()).toBe(0);
    at(5200);
    expect(saved()).toBe(5200);
    at(9000);
    expect(saved()).toBe(5200);
  });

  it('暂停和切到后台时立即存', async () => {
    await playAt(0);
    const saved = () => JSON.parse(h.platform.storage.get('player.state') ?? '{}').positionMs;
    h.engine.emit({ type: 'progress', id: 'kw_1', positionMs: 2000, durationMs: 180_000, bufferedMs: 0 });
    store().toggle();
    expect(saved()).toBe(2000);
    store().toggle();
    h.engine.emit({ type: 'progress', id: 'kw_1', positionMs: 3000, durationMs: 180_000, bufferedMs: 0 });
    for (const fn of h.appState) fn('background');
    expect(saved()).toBe(3000);
  });

  it('没有存过时什么都不恢复', () => {
    expect(store()).toMatchObject({ state: 'idle', queue: [] });
    expect(store().current()).toBeNull();
  });

  it('队列编辑后也存下来', async () => {
    await playAt(0);
    store().remove(3);
    store().move(2, 1);
    boot({ keepStorage: true });
    expect(store().queue).toEqual(['kw_1', 'kw_3', 'kw_2']);
  });
});

it('启动时把缓存上限交给播放器', () => {
  expect(harness().engine.cacheLimit).toBe(1024 * 1024 * 1024);
});

describe('本地缓存离线播与 R2 云端接入', () => {
  it('本地完整缓存即使没有缓存 URL 也能用 radioport-cache:// 直接播放', async () => {
    h.source = null;
    h.engine.cached.add('kw_1_320k');
    store().playList(songs, 0, '测试歌单');
    await settle();
    expect(h.urlCalls).toEqual([]);
    expect(h.engine.loads[0]?.track).toMatchObject({ url: 'radioport-cache://kw_1_320k', cacheKey: 'kw_1_320k' });
  });

  it('L1 命中的缓存音频明显比预期短（广告、试听片段）时删掉，重新走音源', async () => {
    h.engine.cached.add('kw_1_320k');
    h.engine.cachedDuration.set('kw_1_320k', 5_000);
    h.cache.set('url:kw_1_320k', 'http://stale-link');
    store().playList(songs, 0, '测试歌单');
    await settle();
    expect(h.engine.cached.has('kw_1_320k')).toBe(false);
    expect(h.cache.has('url:kw_1_320k')).toBe(false);
    expect(h.urlCalls).toHaveLength(1);
    expect(h.engine.loads.at(-1)?.track.cacheKey).toBe('kw_1_320k');
  });

  it('L2 命中云端 R2 时绕过音源直接拉流，且标记 fromCloud', async () => {
    h.source = null;
    h.cloudLookup.set('kw_1', {
      url: 'https://r2.example/audio/v1/kw_1?X-Amz-Signature=ok',
      canonicalId: 'kw_1',
      quality: '320k',
      mime: 'audio/mpeg',
      size: 8_000_000,
      durationMs: 180_000,
    });
    store().playList(songs, 0, '测试歌单');
    await settle();
    expect(h.urlCalls).toEqual([]);
    expect(store().fromCloud).toBe(true);
    expect(h.engine.loads[0]?.track.url).toContain('r2.example/audio/v1/kw_1');
  });

  it('播放 R2 链接返回 404 时通知清理失效索引，并刷新降级回音源', async () => {
    h.cloudLookup.set('kw_1', {
      url: 'https://r2.example/audio/v1/kw_1?sig=1',
      canonicalId: 'kw_1',
      quality: '320k',
      mime: 'audio/mpeg',
      size: 8_000_000,
      durationMs: 180_000,
    });
    store().playList(songs, 0, '测试歌单');
    await settle();
    h.engine.emit({ type: 'error', id: 'kw_1', code: 'io', message: '404', httpStatus: 404 });
    await settle();
    expect(h.cloudNotFound).toEqual(['kw_1']);
    expect(h.urlCalls).toEqual([{ id: 'kw_1', refresh: true }]);
    expect(store().fromCloud).toBe(false);
  });

  it('第三方音源播放且整首缓存后，收听满 20 秒自动触发转存；试听片段被拦截', async () => {
    await playAt(0);
    h.engine.emit({ type: 'cached', id: 'kw_1', cacheKey: 'kw_1_320k', size: 6_000_000, mime: 'audio/mpeg' });
    await settle();
    expect(h.cloudArchiveCalls).toHaveLength(1);
    // 之前收听时长不够，不锁定 archiveSent；推进满 20 秒后再次评估并成功入队
    for (let pos = 0; pos <= 22_000; pos += 1000) {
      h.engine.emit({ type: 'progress', id: 'kw_1', positionMs: pos, durationMs: 180_000, bufferedMs: 180_000 });
    }
    await settle();
    expect(h.cloudArchiveCalls).toHaveLength(2);
    expect(h.cloudArchiveCalls[1]).toMatchObject({ songId: 'kw_1', canonicalId: 'kw_1', quality: '320k' });

    // 另一首实际时长仅 30 秒（预期 3 分钟）→ 判定试听片段，绝不转存
    h.cloudArchiveCalls.length = 0;
    await playAt(1);
    h.engine.emit({ type: 'progress', id: 'kw_2', positionMs: 1000, durationMs: 30_000, bufferedMs: 30_000 });
    h.engine.emit({ type: 'cached', id: 'kw_2', cacheKey: 'kw_2_320k', size: 500_000, mime: 'audio/mpeg' });
    h.engine.emit({ type: 'ended', id: 'kw_2' });
    await settle();
    expect(h.cloudArchiveCalls).toEqual([]);
  });

  it('切回前台时通知云端（同步其他手机的索引、唤醒上传队列），切到后台时不通知', () => {
    for (const fn of h.appState) fn('background');
    expect(h.cloudForeground).toBe(0);
    for (const fn of h.appState) fn('active');
    expect(h.cloudForeground).toBe(1);
  });
});
