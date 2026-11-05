/**
 * lx 新旧两种歌曲格式的转换（PRD §4.3、§6）。行为和 lx `src/utils/index.ts` 的
 * toNewMusicInfo / toOldMusicInfo 一致，由 tests/core/convert.test.ts 的 golden fixture 保证。
 *
 * - 旧格式：曲库接口返回的、音源脚本读取的格式（songmid、types、_types……）
 * - 新格式：内部保存、lx 备份导出的格式（见 src/core/types/music.ts）
 *
 * 和 lx 的区别：不修改入参（lx 会原地改 _qualitys）。
 */
import type { MusicInfo, QualityItem } from '../types/music';

/** 音源脚本拿到的旧格式。字段名照抄 lx，一个都不能少 */
export type OldMusicInfo = {
  name: string;
  singer: string;
  source: string;
  songmid: string | number;
  interval: string | null;
  albumName: string;
  img: string;
  typeUrl: Record<string, never>;
  albumId?: string | number;
  types: unknown[];
  _types: Record<string, unknown>;
  hash?: string;
  strMediaMid?: string;
  albumMid?: string;
  songId?: number;
  copyrightId?: string;
  lrcUrl?: string;
  mrcUrl?: string;
  trcUrl?: string;
  filePath?: string;
  ext?: string;
};

export function toOldMusicInfo(m: MusicInfo): OldMusicInfo {
  const o: OldMusicInfo = {
    name: m.name,
    singer: m.singer,
    source: m.source,
    songmid: m.meta.songId,
    interval: m.interval,
    albumName: m.meta.albumName,
    img: m.meta.picUrl ?? '',
    typeUrl: {},
    types: [],
    _types: {},
  };
  switch (m.source) {
    case 'local':
      o.filePath = m.meta.filePath;
      o.ext = m.meta.ext;
      o.albumId = '';
      return o;
    case 'kg':
      Object.assign(o, { albumId: m.meta.albumId, types: m.meta.qualitys, _types: m.meta._qualitys, hash: m.meta.hash });
      return o;
    case 'tx':
      Object.assign(o, {
        albumId: m.meta.albumId,
        types: m.meta.qualitys,
        _types: m.meta._qualitys,
        strMediaMid: m.meta.strMediaMid,
        albumMid: m.meta.albumMid,
        songId: m.meta.id,
      });
      return o;
    case 'mg':
      Object.assign(o, {
        albumId: m.meta.albumId,
        types: m.meta.qualitys,
        _types: m.meta._qualitys,
        copyrightId: m.meta.copyrightId,
        lrcUrl: m.meta.lrcUrl,
        mrcUrl: m.meta.mrcUrl,
        trcUrl: m.meta.trcUrl,
      });
      return o;
    default:
      Object.assign(o, { albumId: m.meta.albumId, types: m.meta.qualitys, _types: m.meta._qualitys });
      return o;
  }
}

/** 旧格式 → 新格式。顺带把 flac32bit 改名为 flac24bit */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function toNewMusicInfo(old: any): MusicInfo {
  const meta: Record<string, unknown> = {
    songId: old.songmid,
    albumName: old.albumName,
    picUrl: old.img,
  };
  const info: Record<string, unknown> = {
    id: `${old.source}_${old.songmid}`,
    name: old.name,
    singer: old.singer,
    source: old.source,
    interval: old.interval,
    meta,
  };

  if (old.source === 'local') {
    meta.filePath = old.filePath ?? old.songmid ?? '';
    meta.ext = old.ext ?? /\.(\w+)$/.exec(String(meta.filePath))?.[1] ?? '';
    return info as MusicInfo;
  }

  let qualitys = old.types as QualityItem[] | undefined;
  let _qualitys = old._types as Record<string, unknown> | undefined;
  if (_qualitys && _qualitys.flac32bit && !_qualitys.flac24bit) {
    const { flac32bit, ...rest } = _qualitys;
    _qualitys = { ...rest, flac24bit: flac32bit };
    qualitys = (qualitys ?? []).map((q) => ((q.type as string) === 'flac32bit' ? { ...q, type: 'flac24bit' } : q));
  }
  meta.qualitys = qualitys;
  meta._qualitys = _qualitys;
  meta.albumId = old.albumId;

  switch (old.source) {
    case 'kg':
      meta.hash = old.hash;
      info.id = `${old.songmid}_${old.hash}`;
      break;
    case 'tx':
      meta.strMediaMid = old.strMediaMid;
      meta.albumMid = old.albumMid;
      meta.id = old.songId;
      break;
    case 'mg':
      meta.copyrightId = old.copyrightId;
      meta.lrcUrl = old.lrcUrl;
      meta.mrcUrl = old.mrcUrl;
      meta.trcUrl = old.trcUrl;
      break;
  }
  return info as MusicInfo;
}
