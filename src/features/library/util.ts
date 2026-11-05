import { parseInterval } from '@/store/progress';
import { songById, type SamplePlaylist } from '@/store/sample';
import { seedHash } from '@/ui/components';

/** 歌单封面取第一首歌的封面；示例里按 id 固定挑一首，保证每次一样 */
export function playlistCoverSeed(p: SamplePlaylist): string {
  const ids = p.songIds;
  const id = ids[seedHash(p.id) % ids.length] ?? ids[0] ?? '';
  return id ? songById(id).coverSeed : p.id;
}

export function totalMinutes(ids: string[]): number {
  return Math.round(ids.reduce((t, id) => t + parseInterval(songById(id).interval), 0) / 60000);
}
