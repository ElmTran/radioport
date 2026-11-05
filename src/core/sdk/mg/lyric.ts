/**
 * 咪咕歌词。歌曲信息里带着三个文件地址：mrc（逐字，加密）、lrc（普通）、trc（翻译）。
 * 搜索结果没有 mrc、trc 地址，要先查一次歌曲信息。
 * 行为参考 lx mg/lyric.js。
 */
import type { LyricInfo, MusicInfoOnline } from '../../types/music';
import { BadResponseError, requestText, retry } from '../http';
import { expectSource } from '../util';
import { decryptMrc, parseMrc } from './mrc';
import { getMusicInfos } from './util';

const HEADERS = {
  Referer: 'https://app.c.nf.migu.cn/',
  'User-Agent': 'Mozilla/5.0 (Linux; Android 5.1.1; Nexus 6 Build/LYZ28E) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/59.0.3071.115 Mobile Safari/537.36',
  channel: '0146921',
};

/** 非 200 时重试，lx 最多试 7 次；404 说明文件不存在，直接失败；网络错误不重试 */
function getText(url: string): Promise<string> {
  return retry(
    async () => {
      const { statusCode, body } = await requestText(url, { headers: HEADERS });
      if (statusCode === 200) return body;
      if (statusCode === 404) throw new Error('歌词文件不存在');
      throw new BadResponseError('获取歌词失败');
    },
    { attempts: 7 },
  );
}

type Urls = { mrcUrl?: string; lrcUrl?: string; trcUrl?: string };

export async function getLyric(music: MusicInfoOnline): Promise<LyricInfo> {
  const { meta } = expectSource(music, 'mg');
  let urls: Urls = meta;
  if (meta.mrcUrl == null) {
    const [info] = await getMusicInfos([meta.songId]);
    if (!info) throw new BadResponseError('没有查到歌曲信息');
    urls = info;
  }

  let main: Promise<{ lyric: string; lxlyric: string }>;
  if (urls.mrcUrl) main = getText(urls.mrcUrl).then((text) => parseMrc(decryptMrc(text)));
  else if (urls.lrcUrl) main = getText(urls.lrcUrl).then((text) => ({ lyric: text, lxlyric: '' }));
  else throw new BadResponseError('没有歌词');

  const [info, tlyric] = await Promise.all([main, urls.trcUrl ? getText(urls.trcUrl) : '']);
  return { ...info, tlyric };
}
