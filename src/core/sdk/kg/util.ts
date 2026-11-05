/**
 * 酷狗的公共工具：请求签名、带重试的接口请求、音质列表。
 * 行为参考 lx kg/util.js、kg/songList.js 的 createHttp 和 vendors/infSign.min.js，由 tests/sdk/replay.test.ts 差分。
 */
import { getPlatform } from '../../platform';
import type { Quality } from '../../types/music';
import { requestText, retry, BadResponseError, type RequestOptions } from '../http';
import { sizeFormate, type RawSong } from '../util';

// ---------------------------------------------------------------- 签名

const ANDROID_KEY = 'OIlwieks28dk2k092lksi2UIkp';
const WEB_KEY = 'NVPh5oo715z5DIWAeQlhMDsWXXQV4hwt';

/**
 * 酷狗接口的 signature：参数按 `k=v` 排序后直接拼接（不带 &），前后各夹一次密钥，再拼请求体，取 md5。
 * 安卓客户端和网页用不同的密钥。
 */
export function signParams(params: string, platform: 'android' | 'web' = 'android', body = ''): string {
  const key = platform === 'web' ? WEB_KEY : ANDROID_KEY;
  const sorted = params.split('&').sort();
  return getPlatform().crypto.md5(`${key}${sorted.join('')}${body}${key}`);
}

/**
 * 酷狗 H5 页面的签名（lx 直接引用了网页里的 infSign.min.js）。
 * lx 用的是 isCDN 模式：只补 srcappid 和 clientver 两个公共参数，不带时间戳，所以结果是确定的。
 */
export function signH5(params: Record<string, string | number>): string {
  const all: Record<string, string | number> = { srcappid: '2919', clientver: '20000', ...params };
  const pairs = Object.keys(all)
    .sort()
    .map((k) => `${k}=${all[k]}`);
  return getPlatform().crypto.md5(`${WEB_KEY}${pairs.join('')}${WEB_KEY}`);
}

// ---------------------------------------------------------------- 请求

/** lx 的 fetchData：响应能解析成 JSON 就给对象，否则给原文 */
export function parseBody(text: string): any {
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
}

/**
 * 酷狗的接口用 error_code、errcode、err_code 三种字段表示成功与否。
 * lx 里有两份几乎一样的实现：
 * - songList.js 的 createHttp：取第一个不是 undefined 的字段，要严格等于 0；
 * - util.js 的 createHttpFetch：取第一个不是 null/undefined 的字段，宽松比较（'0' 也算成功）。
 */
function isSuccess(body: any, loose: boolean): boolean {
  if (loose) {
    // eslint-disable-next-line eqeqeq -- 和 lx 一样宽松比较
    return (body?.error_code ?? body?.errcode ?? body?.err_code) == 0;
  }
  const code = body?.error_code !== undefined ? body.error_code : body?.errcode !== undefined ? body.errcode : body?.err_code;
  return code === 0;
}

/**
 * 酷狗接口的通用请求（lx 的 createHttp）：网络错误、非 200、错误码都重试，共 3 次。
 * 成功时返回 data；没有 data 时，info 是数组就返回整个响应体，否则返回 info。
 */
export function kgFetch(url: string, opts: RequestOptions = {}, { loose = false }: { loose?: boolean } = {}): Promise<any> {
  return retry(
    async () => {
      const resp = await requestText(url, opts);
      const body = parseBody(resp.body);
      if (resp.statusCode !== 200 || !isSuccess(body, loose)) throw new BadResponseError(`酷狗接口返回错误：${url}`);
      if (body.data) return body.data;
      if (Array.isArray(body.info)) return body;
      return body.info;
    },
    { network: true },
  );
}

// ---------------------------------------------------------------- 音质

export type QualityEntry = readonly [type: Quality, size: number, hash: string];

/** 酷狗每个音质有自己的 hash，取链时要用对应音质的 hash */
export function toQualities(entries: readonly QualityEntry[]): Pick<RawSong, 'types' | '_types'> {
  const types: RawSong['types'] = [];
  const _types: RawSong['_types'] = {};
  for (const [type, rawSize, hash] of entries) {
    const size = sizeFormate(rawSize);
    types.push({ type, size, hash });
    _types[type] = { size, hash };
  }
  return { types, _types };
}

// ---------------------------------------------------------------- 杂项

/** 'mm:ss' → 秒。歌词接口要传时长；格式不对时和 lx 一样得到 NaN */
export function intervalToSeconds(interval: string | null): number {
  if (!interval) return 0;
  let seconds = 0;
  let unit = 1;
  for (const part of interval.split(':').reverse()) {
    seconds += Number(part) * unit;
    unit *= 60;
  }
  return Math.trunc(seconds);
}

export const IPHONE_UA_9 = 'Mozilla/5.0 (iPhone; CPU iPhone OS 9_1 like Mac OS X) AppleWebKit/601.1.46 (KHTML, like Gecko) Version/9.0 Mobile/13B143 Safari/601.1';
export const IPHONE_UA_11 = 'Mozilla/5.0 (iPhone; CPU iPhone OS 11_0 like Mac OS X) AppleWebKit/604.1.38 (KHTML, like Gecko) Version/11.0 Mobile/15A372 Safari/604.1';
export const IPHONE_UA_13 = 'Mozilla/5.0 (iPhone; CPU iPhone OS 13_2_3 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/13.0.3 Mobile/15E148 Safari/604.1';

/** 歌词、封面接口用的 PC 客户端请求头 */
export const PC_CLIENT_HEADERS = {
  'KG-RC': '1',
  'KG-THash': 'expand_search_manager.cpp:852736169:451',
  'User-Agent': 'KuGou2012-9020-ExpandSearchManager',
};
