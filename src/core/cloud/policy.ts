/**
 * R2 音频转存的纯业务策略：试听片段识别、可转存音质、入队门槛、MIME 推断与重试退避。
 *
 * 规则见 docs/cloud-r2.md。纯函数，不依赖外部状态。
 */
import type { Quality } from '../types/music';
import type { CloudQuality } from './catalog';

/** 最小有效音频文件体积（200 KB），避免误把错误 HTML 页面上传 */
export const MIN_AUDIO_BYTES = 200 * 1024;

/** 有效收听门槛（20 秒），避免搜歌误点立刻切歌造成垃圾上传 */
export const MIN_LISTEN_MS = 20_000;

/** 单个任务最多重试次数 */
export const MAX_UPLOAD_ATTEMPTS = 3;

/** 指数退避间隔：30s → 2m → 10m */
const RETRY_DELAYS_MS = [30_000, 120_000, 600_000] as const;

/**
 * 能拿到的音质都可以转存。个人自用、量不大，无损文件大一些也接受；
 * 之前限制在 320K 是为了省空间，现在按「存下来比重新取链更值」来取舍。
 */
export const ARCHIVABLE_QUALITIES: readonly CloudQuality[] = ['128k', '320k', 'flac', 'flac24bit', 'spatial', 'hires'];

/** 音质高低顺序，和 core/player/logic.ts 的 TRY_QUALITIES 一致 */
export const QUALITY_RANK: readonly CloudQuality[] = ['128k', '320k', 'flac', 'spatial', 'flac24bit', 'hires'];

export function isArchivableQuality(quality: Quality): quality is CloudQuality {
  return (ARCHIVABLE_QUALITIES as readonly string[]).includes(quality);
}

/** 新音质比云端已有的高才覆盖升级 */
export function shouldUpgradeQuality(existing: CloudQuality, incoming: CloudQuality): boolean {
  return QUALITY_RANK.indexOf(incoming) > QUALITY_RANK.indexOf(existing);
}

/**
 * 判断实际解码出的音频是否为试听片段（常见为 30s / 60s 试听）。
 *
 * - expectedIntervalMs 来自平台列表的 interval 字段；没有预期时长或本身就是短曲（< 90s）时不误判
 * - 预期 >= 90s 且实际 <= 65s 且不到预期 75% → 试听
 * - 预期 >= 120s 且实际不到预期 60% → 试听 / 严重截断
 */
export function isTrialClip(actualDurationMs: number, expectedIntervalMs: number): boolean {
  if (!Number.isFinite(actualDurationMs) || actualDurationMs <= 0) return false;
  if (!Number.isFinite(expectedIntervalMs) || expectedIntervalMs < 90_000) return false;
  if (actualDurationMs <= 65_000 && actualDurationMs < expectedIntervalMs * 0.75) return true;
  if (expectedIntervalMs >= 120_000 && actualDurationMs < expectedIntervalMs * 0.6) return true;
  return false;
}

export type ArchiveCandidateInput = {
  enabled: boolean;
  quality: Quality;
  existingQuality: CloudQuality | null;
  sizeBytes: number;
  actualDurationMs: number;
  expectedIntervalMs: number;
  listenedMs: number;
  completedNaturally: boolean;
  inPlaylist: boolean;
};

export type ArchiveDecision =
  | { ok: true; upgrade: boolean }
  | {
      ok: false;
      reason: 'disabled' | 'quality-exceeds-cap' | 'already-archived' | 'too-small' | 'trial-clip' | 'insufficient-listen';
    };

export function evaluateArchiveCandidate(input: ArchiveCandidateInput): ArchiveDecision {
  if (!input.enabled) return { ok: false, reason: 'disabled' };
  if (!isArchivableQuality(input.quality)) return { ok: false, reason: 'quality-exceeds-cap' };
  if (input.existingQuality && !shouldUpgradeQuality(input.existingQuality, input.quality)) {
    return { ok: false, reason: 'already-archived' };
  }
  if (!Number.isFinite(input.sizeBytes) || input.sizeBytes < MIN_AUDIO_BYTES) {
    return { ok: false, reason: 'too-small' };
  }
  if (isTrialClip(input.actualDurationMs, input.expectedIntervalMs)) {
    return { ok: false, reason: 'trial-clip' };
  }
  if (!input.completedNaturally && !input.inPlaylist && input.listenedMs < MIN_LISTEN_MS) {
    return { ok: false, reason: 'insufficient-listen' };
  }
  return { ok: true, upgrade: input.existingQuality !== null };
}

/** 推断音频 MIME，优先用播放器/缓存报告的容器类型，否则按链接后缀，最后回退 audio/mpeg */
export function mimeForAudio(reportedMime?: string | null, url?: string | null): string {
  const clean = reportedMime?.split(';')[0]?.trim().toLowerCase();
  if (clean && clean.startsWith('audio/')) return clean;
  if (url) {
    const path = url.split(/[?#]/)[0]?.toLowerCase() ?? '';
    if (path.endsWith('.m4a') || path.endsWith('.mp4')) return 'audio/mp4';
    if (path.endsWith('.ogg') || path.endsWith('.opus')) return 'audio/ogg';
    if (path.endsWith('.aac')) return 'audio/aac';
    if (path.endsWith('.flac')) return 'audio/flac';
    if (path.endsWith('.wav')) return 'audio/wav';
    if (path.endsWith('.mp3')) return 'audio/mpeg';
  }
  return 'audio/mpeg';
}

export function retryDelayMs(attempt: number): number {
  const idx = Math.max(0, Math.min(RETRY_DELAYS_MS.length - 1, attempt - 1));
  return RETRY_DELAYS_MS[idx]!;
}
