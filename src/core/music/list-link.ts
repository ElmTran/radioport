/**
 * PRD F3 打开歌单：用户粘贴的可能是纯链接、ID，也可能是 App 分享出来的一段话
 * （"分享xx创建的歌单《yy》: https://… (@网易云音乐)"）。
 * 这里只把链接或 ID 取出来、判断平台，真正的解析在各平台 SDK 的 getDetail 里。
 */
import type { OnlineSource } from '../types/music';

const HOSTS: readonly (readonly [RegExp, OnlineSource])[] = [
  [/(^|\.)(163\.com|163cn\.tv)$/i, 'wy'],
  [/(^|\.)qq\.com$/i, 'tx'],
  [/(^|\.)kugou\.com$/i, 'kg'],
  [/(^|\.)kuwo\.cn$/i, 'kw'],
  [/(^|\.)(migu\.cn|cmvideo\.cn)$/i, 'mg'],
];

/** 链接到空白或中文标点为止 */
const URL_IN_TEXT = /https?:\/\/[^\s　-〿一-鿿＀-￯]+/i;

export type ListInput = { source: OnlineSource; id: string };

/** 识别不出平台时用 fallback（当前选中的平台）。输入里既没有链接、又不像 ID 时返回 null */
export function parseListInput(text: string, fallback: OnlineSource): ListInput | null {
  const t = text.trim();
  if (!t) return null;
  const url = URL_IN_TEXT.exec(t)?.[0];
  if (!url) return /\s/.test(t) ? null : { source: fallback, id: t };
  const host = /^https?:\/\/([^/?#:]+)/i.exec(url)?.[1] ?? '';
  return { source: HOSTS.find(([re]) => re.test(host))?.[1] ?? fallback, id: url };
}
