/**
 * 酷狗歌词。两步：search 按歌名、hash、时长找候选，download 下载内容。
 * 逐字歌词是 krc：base64 解码后去掉 4 字节头（'krc1'），与固定密钥异或，再 zlib 解压。
 * 行为参考 lx kg/lyric.js、kg/util.js 的 decodeLyric。
 */
import { getPlatform } from '../../platform';
import type { LyricInfo, MusicInfoOnline } from '../../types/music';
import { base64ToBytes, utf8 } from '../../util/bytes';
import { BadResponseError, requestText, retry } from '../http';
import { decodeName, expectSource } from '../util';
import { intervalToSeconds, PC_CLIENT_HEADERS } from './util';

// https://github.com/lyswhut/lx-music-desktop/issues/296#issuecomment-683285784
const KRC_KEY = new Uint8Array([0x40, 0x47, 0x61, 0x77, 0x5e, 0x32, 0x74, 0x47, 0x51, 0x36, 0x31, 0x2d, 0xce, 0xd2, 0x6e, 0x69]);

export function decodeKrc(content: string): string {
  if (!content.length) throw new BadResponseError('歌词内容为空');
  const bytes = base64ToBytes(content).slice(4);
  for (let i = 0; i < bytes.length; i++) bytes[i] = (bytes[i] as number) ^ (KRC_KEY[i % KRC_KEY.length] as number);
  return utf8.decode(getPlatform().zip.inflate(bytes));
}

// ---------------------------------------------------------------- krc → lxlyric

/** 文件开头的 [id:$xxxxxxxx] 行（可能带 BOM），lx 把它连同前面的内容一起去掉 */
const HEAD = /^.*\[id:\$\w+\]\n/;
const LANGUAGE = /\[language:([\w=\\/+]+)\]/;
const LANGUAGE_LINE = /\[language:[\w=\\/+]+\]\n/;
/** krc 的行：[开始毫秒,时长毫秒]<相对开始,时长,0>字… */
const LINE = /\[((\d+),\d+)\].*/;
const LINE_ALL = /\[((\d+),\d+)\].*/g;

const pad = (n: number, len: number): string => String(n).padStart(len, '0');

/** 毫秒 → mm:ss.mmm（分钟可以超过两位） */
function formatTime(ms: number): string {
  const seconds = ms / 1000;
  return `${pad(Math.trunc(seconds / 60), 2)}:${pad(Math.trunc(seconds % 60), 2)}.${pad(ms % 1000, 3)}`;
}

/**
 * krc 的 language 标签是 base64 的 JSON：type 0 是罗马音，type 1 是翻译，
 * lyricContent 每项对应一行歌词，是这一行的字（或整句）组成的数组。
 */
type LanguageLines = (string[] | string | undefined)[];

function parseLanguage(b64: string): { roman?: LanguageLines; trans?: LanguageLines } {
  const json = JSON.parse(utf8.decode(base64ToBytes(b64)));
  const out: { roman?: LanguageLines; trans?: LanguageLines } = {};
  for (const item of json.content) {
    if (item.type === 0) out.roman = [...item.lyricContent];
    else if (item.type === 1) out.trans = [...item.lyricContent];
  }
  return out;
}

export function parseKrc(raw: string): Required<LyricInfo> {
  let str = raw.replace(/\r/g, '').replace(HEAD, '');

  let roman: LanguageLines | undefined;
  let trans: LanguageLines | undefined;
  const language = LANGUAGE.exec(str);
  if (language) {
    str = str.replace(LANGUAGE_LINE, '');
    ({ roman, trans } = parseLanguage(language[1] as string));
  }

  // 第 i 个带时间的歌词行对应罗马音、翻译的第 i 项，给它们加上同样的时间标签。
  // 行数对不上时和 lx 一样：多出来的歌词行得到只有时间的空行，多出来的罗马音、翻译保持原样
  let i = 0;
  const tagLine = (lines: LanguageLines | undefined, time: string) => {
    if (lines) lines[i] = `[${time}]${(lines[i] as string[] | undefined)?.join('') ?? ''}`;
  };
  const timed = str.replace(LINE_ALL, (line) => {
    const m = LINE.exec(line) as RegExpExecArray;
    const time = formatTime(parseInt(m[2] as string, 10));
    tagLine(roman, time);
    tagLine(trans, time);
    i++;
    return line.replace(m[1] as string, time);
  });

  // krc 的逐字是 <开始,时长,0>，去掉第三个数就是 lxlyric
  const lxlyric = decodeName(timed.replace(/<(\d+,\d+),\d+>/g, '<$1>'));
  return {
    lyric: lxlyric.replace(/<\d+,\d+>/g, ''),
    tlyric: decodeName(trans ? trans.join('\n') : ''),
    rlyric: decodeName(roman ? roman.join('\n') : ''),
    lxlyric,
  };
}

// ---------------------------------------------------------------- 接口

/** utf8.decode（TextDecoder）会吃掉开头的 BOM；lx 用 Buffer 解码会保留，这里补回去 */
function decodeKeepBom(bytes: Uint8Array): string {
  const text = utf8.decode(bytes);
  return bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf ? `\ufeff${text}` : text;
}

/** 歌词接口非 200 时重试，lx 最多试 7 次；网络错误不重试 */
function requestLyricApi(url: string): Promise<any> {
  return retry(
    async () => {
      const resp = await requestText(url, { headers: PC_CLIENT_HEADERS });
      if (resp.statusCode !== 200) throw new BadResponseError('歌词获取失败');
      return resp.body;
    },
    { attempts: 7 },
  ).then((body) => JSON.parse(body));
}

type Candidate = { id: string; accessKey: string; fmt: 'krc' | 'lrc' };

async function searchLyric(name: string, hash: string, seconds: number): Promise<Candidate | null> {
  const body = await requestLyricApi(`http://lyrics.kugou.com/search?ver=1&man=yes&client=pc&keyword=${encodeURIComponent(name)}&hash=${hash}&timelength=${seconds}&lrctxt=1`);
  if (!body.candidates.length) return null;
  const info = body.candidates[0];
  // krctype 1 是逐字歌词；contenttype 1 的是普通 lrc 包装成的 krc，按 lrc 取
  // eslint-disable-next-line eqeqeq -- 平台给的可能是字符串，和 lx 一样宽松比较
  const fmt = info.krctype == 1 && info.contenttype != 1 ? 'krc' : 'lrc';
  return { id: info.id, accessKey: info.accesskey, fmt };
}

async function downloadLyric({ id, accessKey, fmt }: Candidate): Promise<LyricInfo> {
  const body = await requestLyricApi(`http://lyrics.kugou.com/download?ver=1&client=pc&id=${id}&accesskey=${accessKey}&fmt=${fmt}&charset=utf8`);
  switch (body.fmt) {
    case 'krc':
      return parseKrc(decodeKrc(body.content));
    case 'lrc':
      return { lyric: decodeKeepBom(base64ToBytes(body.content)), tlyric: '', rlyric: '', lxlyric: '' };
    default:
      throw new BadResponseError(`未知歌词格式：${body.fmt}`);
  }
}

export async function getLyric(music: MusicInfoOnline): Promise<LyricInfo> {
  const kg = expectSource(music, 'kg');
  const candidate = await searchLyric(kg.name, kg.meta.hash, intervalToSeconds(kg.interval));
  if (!candidate) throw new BadResponseError('没有找到歌词');
  return downloadLyric(candidate);
}
