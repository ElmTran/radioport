/**
 * 按 hash 批量取歌曲信息。酷狗的歌单接口大多只给 hash，歌名、歌手、音质都要再查一次。
 * 行为参考 lx kg/songList.js 的 getMusicInfos、createTask、filterData2。
 */
import type { MusicInfoOnline } from '../../types/music';
import { decodeName, formatPlayTime, toMusicInfo } from '../util';
import { kgFetch, toQualities } from './util';

const BATCH = 100;
const URL = 'http://gateway.kugou.com/v2/album_audio/audio';
const HEADERS = {
  'KG-THash': '13a3164',
  'KG-RC': '1',
  'KG-Fake': '0',
  'KG-RF': '00869891',
  'User-Agent': 'Android712-AndroidPhone-11451-376-0-FeeCacheUpdate-wifi',
  'x-router': 'kmr.service.kugou.com',
};

/** 同一个 hash 只查一次，保留第一次出现的位置 */
function uniqueHashes(list: { hash: string }[]): { hash: string }[] {
  const seen = new Set<string>();
  const out: { hash: string }[] = [];
  for (const { hash } of list) {
    if (seen.has(hash)) continue;
    seen.add(hash);
    out.push({ hash });
  }
  return out;
}

function requestBatch(data: { hash: string }[]): Promise<any[]> {
  return kgFetch(URL, {
    method: 'post',
    headers: HEADERS,
    // 字段顺序和 lx 一致：请求体要逐字节相同
    json: {
      data,
      area_code: '1',
      show_privilege: 1,
      show_album_info: '1',
      is_publish: '',
      appid: 1005,
      clientver: 11451,
      mid: '1',
      dfid: '-',
      clienttime: Date.now(),
      key: 'OIlwieks28dk2k092lksi2UIkp',
      fields: 'album_info,author_name,audio_info,ori_audio_name,base,songname',
    },
  }).then((groups: any[][]) => groups.map((g) => g[0]));
}

/** 接口给的大小是字符串，'0' 表示没有这个音质 */
function toSong(item: any): MusicInfoOnline {
  const audio = item.audio_info;
  return toMusicInfo({
    singer: decodeName(item.author_name),
    name: decodeName(item.songname),
    albumName: decodeName(item.album_info.album_name),
    albumId: item.album_info.album_id,
    songmid: audio.audio_id,
    source: 'kg',
    interval: formatPlayTime(parseInt(audio.timelength, 10) / 1000),
    img: null,
    hash: audio.hash,
    ...toQualities(
      (
        [
          ['128k', audio.filesize, audio.hash],
          ['320k', audio.filesize_320, audio.hash_320],
          ['flac', audio.filesize_flac, audio.hash_flac],
          ['flac24bit', audio.filesize_high, audio.hash_high],
        ] as const
      )
        .filter(([, size]) => size !== '0')
        .map(([type, size, hash]) => [type, parseInt(size, 10), hash] as const),
    ),
  });
}

export async function getMusicInfos(list: { hash: string }[]): Promise<MusicInfoOnline[]> {
  const hashes = uniqueHashes(list);
  const batches: { hash: string }[][] = [];
  for (let i = 0; i < hashes.length; i += BATCH) batches.push(hashes.slice(i, i + BATCH));
  const items = (await Promise.all(batches.map(requestBatch))).flat();

  // 查不到的 hash 对应 undefined；不同 hash 可能是同一首歌，按 audio_id 去重
  const seen = new Set<string>();
  const songs: MusicInfoOnline[] = [];
  for (const item of items) {
    if (!item) continue;
    const id = item.audio_info.audio_id;
    if (seen.has(id)) continue;
    seen.add(id);
    songs.push(toSong(item));
  }
  return songs;
}
