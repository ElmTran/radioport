/**
 * 歌曲数据模型：lx 新版 MusicInfo 的形状。
 *
 * 保持和 lx 完全一致的字段，原因有两个：
 * - 导入的 lx 备份（F7）就是这个形状；
 * - 交给音源脚本的旧格式 musicInfo 由 toOldMusicInfo 从这些字段转出来。
 *
 * id 规则（和 lx 的 toNewMusicInfo 一致）：一般是 `${source}_${songId}`，
 * 但 kg 是 `${songId}_${hash}`。
 */

/** 顺序就是优先级：平台切换按这个顺序排，换源时同样匹配程度的候选也按它先后（网易云排第一） */
export const ONLINE_SOURCES = ['wy', 'kw', 'kg', 'tx', 'mg'] as const;
export type OnlineSource = (typeof ONLINE_SOURCES)[number];
export type Source = OnlineSource | 'local';

/**
 * 音质。128k / 192k / 320k / flac / flac24bit 是各平台常见的；
 * spatial（空间音频）、atmos（杜比全景声）、atmos_plus（杜比全景声＋）、hires（Hi-Res）、master（母带）
 * 只有部分音源在个别平台上提供，具体某个平台支持哪些由音源脚本 reportStatus 里的 qualitys 决定。
 * 这个数组按从低到高排，bestQuality 靠顺序取最高。
 */
export const QUALITIES = ['128k', '192k', '320k', 'flac', 'spatial', 'atmos', 'flac24bit', 'atmos_plus', 'hires', 'master'] as const;
export type Quality = (typeof QUALITIES)[number];

/** 从高到低：取链降级、云端覆盖升级、界面排序统一用这个顺序 */
export const QUALITY_ORDER: readonly Quality[] = ['master', 'hires', 'atmos_plus', 'flac24bit', 'atmos', 'spatial', 'flac', '320k', '192k', '128k'];

export type QualityItem = { type: Quality; size: string | null };
export type QualityItemKg = QualityItem & { hash: string };
export type QualityMap = Partial<Record<Quality, { size: string | null }>>;
export type QualityMapKg = Partial<Record<Quality, { size: string | null; hash: string }>>;

type MetaBase = {
  /** 歌曲 ID。mg 是 copyrightId，local 是文件路径 */
  songId: string | number;
  albumName: string;
  picUrl?: string | null;
};

type MetaOnline = MetaBase & {
  qualitys: QualityItem[];
  _qualitys: QualityMap;
  albumId?: string | number;
};

export type MetaKg = Omit<MetaOnline, 'qualitys' | '_qualitys'> & {
  qualitys: QualityItemKg[];
  _qualitys: QualityMapKg;
  hash: string;
};

export type MetaTx = MetaOnline & {
  strMediaMid: string;
  /** tx 的数字 songId */
  id?: number;
  albumMid?: string;
};

export type MetaMg = MetaOnline & {
  copyrightId: string;
  lrcUrl?: string;
  mrcUrl?: string;
  trcUrl?: string;
};

export type MetaLocal = MetaBase & { filePath: string; ext: string };

type Base<S extends Source, M> = {
  id: string;
  name: string;
  singer: string;
  source: S;
  /** 格式化后的时长，比如 03:55 */
  interval: string | null;
  meta: M;
};

export type MusicInfoKw = Base<'kw', MetaOnline>;
export type MusicInfoWy = Base<'wy', MetaOnline>;
export type MusicInfoKg = Base<'kg', MetaKg>;
export type MusicInfoTx = Base<'tx', MetaTx>;
export type MusicInfoMg = Base<'mg', MetaMg>;
export type MusicInfoLocal = Base<'local', MetaLocal>;

export type MusicInfoOnline = MusicInfoKw | MusicInfoWy | MusicInfoKg | MusicInfoTx | MusicInfoMg;
export type MusicInfo = MusicInfoOnline | MusicInfoLocal;

export type LyricInfo = {
  lyric: string;
  tlyric?: string | null;
  rlyric?: string | null;
  lxlyric?: string | null;
};

export function isOnline(m: MusicInfo): m is MusicInfoOnline {
  return m.source !== 'local';
}
