/**
 * PRD F7：导入 LX 数据（.lxmc 或 .json）。
 *
 * 只做解析和整理，不碰存储：返回要写入的歌单，冲突处理由调用方（数据层 + 界面）决定。
 * 解压走 platform.zip.gunzip（.lxmc 是 gzip 压缩的 JSON）。
 */
import { getPlatform } from '../platform';

/** lx 新版歌曲。这里只依赖导入需要的字段，其余字段原样保留 */
export type LxMusicInfo = {
  id: string;
  name: string;
  singer: string;
  source: string;
  interval: string | null;
  meta: { _qualitys?: Record<string, unknown>; qualitys?: { type: string }[] } & Record<string, unknown>;
} & Record<string, unknown>;

export type LxList = {
  id: string;
  name: string;
  list: LxMusicInfo[];
  source?: string;
  sourceListId?: string;
  locationUpdateTime?: number | null;
};

export type ImportedList = {
  /** 导入后的 id：lx 的 love 合并进"我喜欢"（id 仍为 love），default 变成普通歌单 */
  id: string;
  name: string;
  songs: LxMusicInfo[];
  source?: string;
  sourceListId?: string;
  /** 原始 lx 列表 id，用于提示 */
  lxId: string;
};

export type ImportResult = {
  type: 'playList_v2' | 'allData_v2' | 'playListPart_v2';
  lists: ImportedList[];
};

export class ImportError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ImportError';
  }
}

const SUPPORTED = new Set(['playList_v2', 'allData_v2', 'playListPart_v2']);
const OLD = new Set(['playList', 'allData', 'playListPart', 'defautlList']);

/** 读取文件内容：.lxmc 先 gunzip。lx PC v1.14.0 有导出数据被序列化两次的问题，这里兼容 */
export function parseFile(bytes: Uint8Array, fileName: string): unknown {
  const raw = fileName.toLowerCase().endsWith('.json') ? bytes : getPlatform().zip.gunzip(bytes);
  let data: unknown = JSON.parse(new TextDecoder().decode(raw));
  if (typeof data === 'string') {
    try {
      data = JSON.parse(data);
    } catch {
      // 保持原样，交给下面判断类型
    }
  }
  return data;
}

export function importLxData(data: unknown): ImportResult {
  if (!data || typeof data !== 'object' || !('type' in data)) throw new ImportError('不是 LX 的备份文件');
  const type = String((data as { type: unknown }).type);
  if (OLD.has(type)) throw new ImportError('这是 LX 旧版的备份格式，暂不支持，请在 LX 里重新导出');
  if (!SUPPORTED.has(type)) throw new ImportError(`不支持的备份类型：${type}`);

  const d = data as { type: string; data?: unknown; playList?: unknown };
  let lists: LxList[];
  if (type === 'playList_v2') lists = asLists(d.data);
  else if (type === 'allData_v2') lists = asLists(d.playList);
  else lists = [asList(d.data)];

  return { type: type as ImportResult['type'], lists: lists.map(convertList) };
}

function asLists(v: unknown): LxList[] {
  if (!Array.isArray(v)) throw new ImportError('备份文件里没有歌单数据');
  return v.map(asList);
}

function asList(v: unknown): LxList {
  if (!v || typeof v !== 'object') throw new ImportError('歌单数据格式不对');
  const l = v as Partial<LxList>;
  if (typeof l.id !== 'string' || !Array.isArray(l.list)) throw new ImportError('歌单数据格式不对');
  return { ...l, id: l.id, name: typeof l.name === 'string' ? l.name : l.id, list: l.list };
}

function convertList(l: LxList): ImportedList {
  const songs = filterMusicList(l.list).map(fixQuality);
  if (l.id === 'love') return { id: 'love', name: '我喜欢', songs, lxId: l.id };
  // 试听列表变成普通歌单，用新 id 避免和别的歌单冲突
  if (l.id === 'default') return { id: 'lx_default', name: l.name || '试听列表', songs, lxId: l.id };
  return {
    id: l.id,
    name: l.name,
    songs,
    source: l.source,
    sourceListId: l.sourceListId,
    lxId: l.id,
  };
}

/** 和 lx 的 filterMusicList 一致：去掉没有 id 或名字的歌、同 id 去重；singer 为空补成空字符串 */
export function filterMusicList(list: LxMusicInfo[]): LxMusicInfo[] {
  const ids = new Set<string>();
  const out: LxMusicInfo[] = [];
  for (const s of list) {
    if (!s || !s.id || ids.has(s.id) || !s.name) continue;
    ids.add(s.id);
    out.push(s.singer == null ? { ...s, singer: '' } : s);
  }
  return out;
}

/** 和 lx 的 fixNewMusicInfoQuality 一致：把 flac32bit 改名为 flac24bit。不修改入参 */
export function fixQuality(m: LxMusicInfo): LxMusicInfo {
  if (m.source === 'local') return m;
  const q = m.meta?._qualitys;
  if (!q || !q.flac32bit || q.flac24bit) return m;
  const { flac32bit, ...rest } = q;
  return {
    ...m,
    meta: {
      ...m.meta,
      _qualitys: { ...rest, flac24bit: flac32bit },
      qualitys: (m.meta.qualitys ?? []).map((x) => (x.type === 'flac32bit' ? { ...x, type: 'flac24bit' } : x)),
    },
  };
}

/** 导入摘要，界面上用来让用户确认 */
export function summarize(r: ImportResult): { lists: number; songs: number } {
  return { lists: r.lists.length, songs: r.lists.reduce((t, l) => t + l.songs.length, 0) };
}
