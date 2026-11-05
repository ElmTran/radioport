/**
 * QQ 音乐歌词。接口返回 hex 加密的 QRC（见 qrc.ts），原文、翻译、罗马音各一份：
 * - 原文和罗马音是 QRC：每行 `[行开始,行时长]`，每个字后面跟 `(绝对开始,时长)`；
 * - 翻译是普通 LRC。翻译和罗马音的时间标签要换成原文对应行的，才能对齐显示。
 * 行为参考 lx tx/lyric.js、musicInfo.js。
 */
import type { LyricInfo, MusicInfoOnline } from '../../types/music';
import { BadResponseError, requestJson, retry } from '../http';
import { expectSource } from '../util';
import { decodeQrc } from './qrc';
import { isZero } from './util';

const LINE_TIME = /^\[(\d+),\d+\]/;
const LRC_TIME = /^\[([\d:.]+)\]/;
const WORD_TIME = /\(\d+,\d+\)/;
const WORD_TIME_ALL = /(\(\d+,\d+\))/g;

/** 毫秒 → [mm:ss.mmm] */
function msFormat(ms: number): string {
  const seconds = ms / 1000;
  const m = String(Math.trunc(seconds / 60)).padStart(2, '0');
  const s = String(Math.trunc(seconds % 60)).padStart(2, '0');
  return `[${m}:${s}.${String(ms % 1000).padStart(3, '0')}]`;
}

/** 去掉 QRC 外面的 XML，只留 LyricContent 属性里的内容 */
const removeTag = (text: string): string => text.replace(/^[\S\s]*?LyricContent="/, '').replace(/"\/>[\S\s]*?$/, '');

/** QRC 原文 → 普通歌词 + lxlyric。逐字时间从绝对时间换成相对行首 */
function parseQrcLyric(text: string): { lyric: string; lxlyric: string } {
  const content = text.trim().replace(/\r/g, '');
  if (!content) return { lyric: '', lxlyric: '' };
  const lrcLines: string[] = [];
  const lxLines: string[] = [];

  for (const raw of content.split('\n')) {
    const line = raw.trim();
    const m = LINE_TIME.exec(line);
    if (!m) {
      if (line.startsWith('[offset')) {
        lxLines.push(line);
        lrcLines.push(line);
      }
      // 没有 QRC 字幕的歌，接口给的就是普通 LRC
      if (LRC_TIME.test(line)) lrcLines.push(line);
      continue;
    }

    const lineStart = parseInt(m[1] as string, 10);
    const timeTag = msFormat(lineStart);
    const words = line.replace(LINE_TIME, '');
    lrcLines.push(`${timeTag}${words.replace(WORD_TIME_ALL, '')}`);

    const times = words.match(WORD_TIME_ALL);
    if (!times) continue;
    // QRC 是"字(开始,时长)"，lxlyric 是"<开始,时长>字"，所以第 i 个时间配第 i 段文字
    const texts = words.split(WORD_TIME);
    const out = times.map((t, i) => {
      const [, start, duration] = /\((\d+),(\d+)\)/.exec(t) as RegExpExecArray;
      return `<${Math.max(parseInt(start as string, 10) - lineStart, 0)},${duration}>${texts[i]}`;
    });
    lxLines.push(`${timeTag}${out.join('')}`);
  }
  return { lyric: lrcLines.join('\n'), lxlyric: lxLines.join('\n') };
}

/** QRC 罗马音 → 普通 LRC（去掉逐字时间） */
function parseQrcRoma(text: string): string {
  const content = text.trim().replace(/\r/g, '');
  if (!content) return '';
  const lines: string[] = [];
  for (const raw of content.split('\n')) {
    const line = raw.trim();
    const m = LINE_TIME.exec(line);
    if (!m) continue;
    lines.push(`${msFormat(parseInt(m[1] as string, 10))}${line.replace(LINE_TIME, '').replace(WORD_TIME_ALL, '')}`);
  }
  return lines.join('\n');
}

/**
 * `mm:ss.mmm` → 用来比较远近的数。
 * lx 把分钟乘了 3600000（当成小时），只要两边算法一样，比较同一分钟内的时间就没问题；
 * 跨分钟的两行（比如 00:59.95 和 01:00.00）会被认为离得很远——保持和 lx 一致。
 */
function timeValue(time: string): number {
  if (!time) return 0;
  const parts = (time.includes('.') ? time : `${time}.0`).split(/:|\./);
  while (parts.length < 3) parts.unshift('0');
  const [m, s, ms] = parts as [string, string, string];
  return parseInt(m, 10) * 3600000 + parseInt(s, 10) * 1000 + parseInt(ms, 10);
}

/**
 * 把翻译（或罗马音）每行的时间标签换成原文里相差不到 100ms 的那行的。
 * 按顺序往后找，找的过程中跳过的原文行不再回头用；找不到的行丢掉。
 */
function alignToLyric(text: string, lyric: string): string {
  const lyricLines = lyric.split('\n');
  const out: string[] = [];
  for (const line of text.split('\n')) {
    const m = LRC_TIME.exec(line);
    if (!m) continue;
    if (!line.replace(LRC_TIME, '').trim()) continue;
    let time = m[1] as string;
    // 两位小数补成三位，好和原文的毫秒比较
    if (time.includes('.')) time += ''.padStart(3 - (time.split('.')[1] as string).length, '0');
    const t1 = timeValue(time);

    while (lyricLines.length) {
      const lyricLine = lyricLines.shift() as string;
      const lm = LRC_TIME.exec(lyricLine);
      if (!lm) continue;
      if (Math.abs(t1 - timeValue(lm[1] as string)) < 100) {
        out.push(line.replace(LRC_TIME, lm[0]));
        break;
      }
    }
  }
  return out.join('\n');
}

export function parseLyric(qrc: string, trans: string, roma: string): LyricInfo {
  const info = { lyric: '', tlyric: '', rlyric: '', lxlyric: '' };
  if (qrc) Object.assign(info, parseQrcLyric(removeTag(qrc)));
  // 罗马音去掉标签后为空时 lx 会抛错（它的 parseRlyric 这时返回了对象），这里当作没有罗马音
  if (roma) info.rlyric = alignToLyric(parseQrcRoma(removeTag(roma)), info.lyric);
  if (trans) info.tlyric = alignToLyric(trans, info.lyric);
  return info;
}

// ---------------------------------------------------------------- 接口

const songIds = new Map<string, number>();

/** 歌词接口要数字 songId；老数据里可能只有 songmid，先查一次歌曲信息（结果按 songmid 缓存） */
async function getSongId(songmid: string): Promise<number> {
  if (songIds.has(songmid)) return songIds.get(songmid) as number;
  const { body } = await requestJson('https://u.y.qq.com/cgi-bin/musicu.fcg', {
    headers: { 'User-Agent': 'Mozilla/5.0 (compatible; MSIE 9.0; Windows NT 6.1; WOW64; Trident/5.0)' },
    json: {
      comm: { ct: '19', cv: '1859', uin: '0' },
      req: { module: 'music.pf_song_detail_svr', method: 'get_song_detail_yqq', param: { song_type: 0, song_mid: songmid } },
    },
  });
  if (!isZero(body.code) || !isZero(body.req?.code)) throw new Error('获取歌曲信息失败');
  const track = body.req.data.track_info;
  if (!track.file?.media_mid) throw new Error('歌曲信息不完整');
  songIds.set(songmid, track.id);
  return track.id;
}

export async function getLyric(music: MusicInfoOnline): Promise<LyricInfo> {
  const { meta } = expectSource(music, 'tx');
  const songId = meta.id || (await getSongId(String(meta.songId)));
  // lx 的重试写坏了（重试时把 songId 当成歌曲传进去），这里按它的本意重试 4 次
  const data = await retry(
    async () => {
      const { body } = await requestJson('https://u.y.qq.com/cgi-bin/musicu.fcg', {
        headers: {
          referer: 'https://y.qq.com',
          'user-agent': 'Mozilla/5.0 (Windows NT 10.0; WOW64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/86.0.4240.198 Safari/537.36',
        },
        json: {
          comm: { ct: '19', cv: '1859', uin: '0' },
          req: {
            method: 'GetPlayLyricInfo',
            module: 'music.musichallSong.PlayLyricInfo',
            param: {
              format: 'json',
              crypt: 1,
              ct: 19,
              cv: 1873,
              interval: 0,
              lrc_t: 0,
              qrc: 1,
              qrc_t: 0,
              roma: 1,
              roma_t: 0,
              songID: songId,
              trans: 1,
              trans_t: 0,
              type: -1,
            },
          },
        },
      });
      if (!isZero(body.code) || !isZero(body.req?.code)) throw new BadResponseError('获取歌词失败');
      return body.req.data;
    },
    { attempts: 4 },
  );
  return parseLyric(decodeQrc(data.lyric), decodeQrc(data.trans), decodeQrc(data.roma));
}
