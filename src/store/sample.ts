/**
 * 界面开发期的假数据，来自 design/sample-data.json（和设计示例同一份）。
 * 曲库 SDK、音源运行时、数据层接进来以后，store 改为从它们取数据，这个文件删掉。
 */
import raw from '../../design/sample-data.json';

export type SampleSong = (typeof raw.songs)[number];
export type SamplePlaylist = (typeof raw.playlists)[number];

export const sample = raw;

const byId = new Map(raw.songs.map((s) => [s.id, s]));
export function songById(id: string): SampleSong {
  const s = byId.get(id);
  if (!s) throw new Error(`假数据里没有歌曲 ${id}`);
  return s;
}

/** 示例里封面用 picsum 的 seed 图；真实数据换成平台封面 */
export function coverUrl(seed: string, size = 600): string {
  return `https://picsum.photos/seed/${encodeURIComponent(seed)}/${size}/${size}`;
}
