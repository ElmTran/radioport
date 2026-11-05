/**
 * 酷我歌单。id 有几种写法：
 * - `digest-8__123`：普通歌单；`digest-5__123`：分类节点，要先换成歌单 id；`digest-13__123`：专辑
 * - 纯数字：普通歌单
 * - 链接：www.kuwo.cn/playlist_detail/123、m.kuwo.cn/h5app/playlist/123，以及波点的 /bodian/ 链接
 */
import { BadResponseError, requestJson, requestText, retry } from '../http';
import type { SonglistDetail, SonglistInfo, SonglistItem, SonglistPage, SonglistSort, SonglistTag, SonglistTags } from '../types';
import { decodeName, formatPlayTime, playCountText, toMusicInfo, type RawSong } from '../util';
import type { Quality } from '../../types/music';
import { formatSinger, parseMinfo, parseQuotedJson } from './util';

const LIMIT_LIST = 36;
const LIMIT_SONG = 1000;
const LINK = /^.+\/playlist(?:_detail)?\/(\d+)(?:\?.*|&.*$|#.*$|$)/;

const WAPI = 'http://wapi.kuwo.cn/api/pc/classify/playlist';
const LOGIN = 'loginUid=0&loginSid=0&appUid=76039576';
const BD_HEADERS = {
  'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; WOW64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/86.0.4240.198 Safari/537.36',
  plat: 'h5',
};

export const sorts: SonglistSort[] = [
  { id: 'new', name: '最新' },
  { id: 'hot', name: '最热' },
];

// ---------------------------------------------------------------- 标签

const toTagId = (item: any): string => `${item.id}-${item.digest}`;

export async function getTags(): Promise<SonglistTags> {
  const [tags, hotTags] = await Promise.all([
    retry(async () => {
      const { body } = await requestJson(`${WAPI}/getTagList?cmd=rcm_keyword_playlist&user=0&prod=kwplayer_pc_9.0.5.0&vipver=9.0.5.0&source=kwplayer_pc_9.0.5.0&${LOGIN}`);
      if (body.code !== 200) throw new BadResponseError('获取歌单标签失败');
      return body.data.map((type: any) => ({
        name: type.name,
        list: type.data.map(
          (item: any): SonglistTag => ({
            id: toTagId(item),
            name: item.name,
            parentId: String(type.id),
            parentName: type.name,
            source: 'kw',
          }),
        ),
      }));
    }),
    retry(async () => {
      const { body } = await requestJson(`${WAPI}/getRcmTagList?${LOGIN}`);
      if (body.code !== 200) throw new BadResponseError('获取热门标签失败');
      return body.data[0].data.map((item: any): SonglistTag => ({ id: toTagId(item), name: item.name, source: 'kw' }));
    }),
  ]);
  return { tags, hotTags, source: 'kw' };
}

// ---------------------------------------------------------------- 列表

const toItem = (item: any, playCount: string | undefined): SonglistItem => ({
  id: `digest-${item.digest}__${item.id}`,
  name: item.name,
  author: item.uname ?? '',
  img: item.img ?? null,
  desc: item.desc ?? null,
  playCount,
  total: item.total == null ? undefined : Number(item.total),
  source: 'kw',
});

export function getList(sortId: string, tagId: string | null, page: number): Promise<SonglistPage> {
  const [id, type] = tagId ? tagId.split('-') : [null, undefined];
  return retry(async () => {
    if (!id || type === '10000') {
      const url = id
        ? `${WAPI}/getTagPlayList?${LOGIN}&pn=${page}&id=${id}&rn=${LIMIT_LIST}`
        : `${WAPI}/getRcmPlayList?${LOGIN}&&pn=${page}&rn=${LIMIT_LIST}&order=${sortId}`;
      const { body } = await requestJson(url);
      if (body.code !== 200) throw new BadResponseError('获取歌单列表失败');
      return {
        list: body.data.data.map((item: any) => toItem(item, playCountText(item.listencnt))),
        total: Number(body.data.total),
        page: Number(body.data.pn),
        limit: Number(body.data.rn),
        source: 'kw',
      };
    }

    const { body } = await requestJson<any[]>(`http://mobileinterfaces.kuwo.cn/er.s?type=get_pc_qz_data&f=web&id=${id}&prod=pc`);
    if (!body.length) throw new BadResponseError('获取歌单列表失败');
    // digest：5 = 分类，8 = 歌单，13 = 专辑，4 = 歌手
    const list = body
      .flatMap((group) => group.list as any[])
      .filter((item) => ['songlist', 'list', 'album'].includes(item.type))
      .map((item) => toItem(item, item.play_count ? playCountText(item.listencnt) : item.play_count == null ? undefined : String(item.play_count)));
    return { list, total: 1000, page, limit: 1000, source: 'kw' };
  });
}

// ---------------------------------------------------------------- 详情

const toSong = (item: any): RawSong => ({
  singer: formatSinger(decodeName(item.artist)),
  name: decodeName(item.name),
  albumName: decodeName(item.album),
  albumId: item.albumid,
  songmid: item.id,
  source: 'kw',
  interval: formatPlayTime(parseInt(item.duration, 10)),
  img: null,
  ...parseMinfo(item.N_MINFO),
});

function toDetail(body: any, page: number): SonglistDetail {
  return {
    list: body.musiclist.map((item: any) => toMusicInfo(toSong(item))),
    page,
    limit: Number(body.rn),
    total: Number(body.total),
    source: 'kw',
    info: {
      name: body.title,
      img: body.pic ?? null,
      desc: body.info ?? null,
      author: body.uname ?? '',
      playCount: playCountText(body.playnum),
    },
  };
}

function getDigest8(id: string, page: number): Promise<SonglistDetail> {
  return retry(async () => {
    const { body } = await requestJson(
      `http://nplserver.kuwo.cn/pl.svc?op=getlistinfo&pid=${id}&pn=${page - 1}&rn=${LIMIT_SONG}&encode=utf8&keyset=pl2012&identity=kuwo&pcmp4=1&vipver=MUSIC_9.0.5.0_W1&newver=1`,
    );
    if (body.result !== 'ok') throw new BadResponseError('获取歌单详情失败');
    return toDetail(body, page);
  });
}

async function getDigest5(id: string, page: number): Promise<SonglistDetail> {
  const realId = await retry(async () => {
    const { statusCode, body } = await requestJson(`http://qukudata.kuwo.cn/q.k?op=query&cont=ninfo&node=${id}&pn=0&rn=1&fmt=json&src=mbox&level=2`);
    if (statusCode !== 200 || !body.child) throw new BadResponseError('获取歌单详情失败');
    return body.child.length ? body.child[0].sourceid : null;
  });
  return retry(async () => {
    // pn 后面多一个 }：lx 就是这样发的，接口能正常返回，保持一致
    const { body } = await requestJson(
      `http://nplserver.kuwo.cn/pl.svc?op=getlistinfo&pid=${realId}&pn=${page - 1}}&rn=${LIMIT_SONG}&encode=utf-8&keyset=pl2012&identity=kuwo&pcmp4=1`,
    );
    if (body.result !== 'ok') throw new BadResponseError('获取歌单详情失败');
    return toDetail(body, page);
  });
}

// ---------------------------------------------------------------- 专辑

function albumQualities(formats: string): Pick<RawSong, 'types' | '_types'> {
  const types: RawSong['types'] = [];
  const _types: RawSong['_types'] = {};
  const list = formats.split('|');
  const pairs: [string, Quality][] = [
    ['MP3128', '128k'],
    ['MP3H', '320k'],
    ['ALFLAC', 'flac'],
    ['HIRFLAC', 'flac24bit'],
  ];
  for (const [format, type] of pairs) {
    if (!list.includes(format)) continue;
    types.push({ type, size: null });
    _types[type] = { size: null };
  }
  return { types, _types };
}

function getAlbum(id: string, page: number): Promise<SonglistDetail> {
  return retry(async () => {
    const { statusCode, body: text } = await requestText(
      `http://search.kuwo.cn/r.s?pn=${page - 1}&rn=${LIMIT_SONG}&stype=albuminfo&albumid=${id}&show_copyright_off=0&encoding=utf&vipver=MUSIC_9.1.0`,
    );
    if (statusCode !== 200) throw new BadResponseError('获取专辑失败');
    const body = parseQuotedJson(text);
    if (!body.musiclist) throw new BadResponseError('获取专辑失败');
    const name = decodeName(body.name);
    return {
      list: body.musiclist.map((item: any) =>
        toMusicInfo({
          singer: formatSinger(decodeName(item.artist)),
          name: decodeName(item.name),
          albumName: name,
          albumId: body.albumid,
          songmid: item.id,
          source: 'kw',
          interval: null,
          img: item.pic,
          ...albumQualities(item.formats),
        }),
      ),
      page,
      limit: LIMIT_SONG,
      total: parseInt(body.songnum, 10),
      source: 'kw',
      info: {
        name,
        img: (body.img || body.hts_img) ?? null,
        desc: decodeName(body.info),
        author: decodeName(body.artist),
      },
    };
  });
}

// ---------------------------------------------------------------- 波点

const reqId = (): string => {
  const part = () => ((65536 * (1 + Math.random())) | 0).toString(16).substring(1);
  return part() + part() + part() + part() + part() + part() + part() + part();
};

const EMPTY_INFO: SonglistInfo = { name: '', img: '', desc: '', author: '', playCount: '' };

async function getBodianInfo(url: string, pick: (data: any) => SonglistInfo): Promise<SonglistInfo | null> {
  const { body } = await requestJson(url, { headers: BD_HEADERS });
  return body.code === 200 ? pick(body.data) : null;
}

function bodianQualities(audios: any[]): Pick<RawSong, 'types' | '_types'> {
  const bitrates: Record<string, Quality> = { '4000': 'flac24bit', '2000': 'flac', '320': '320k', '128': '128k' };
  const types: RawSong['types'] = [];
  const _types: RawSong['_types'] = {};
  for (const audio of audios) {
    const type = bitrates[audio.bitrate];
    if (!type) continue;
    const size = audio.size == null ? audio.size : String(audio.size).toUpperCase();
    types.push({ type, size });
    _types[type] = { size };
  }
  types.reverse();
  return { types, _types };
}

async function getBodian(link: string, page: number): Promise<SonglistDetail> {
  const uid = /uid=(\d+)/.exec(link)?.[1];
  const listId = /playlistId=(\d+)/.exec(link)?.[1];
  const source = /source=(\d+)/.exec(link)?.[1];
  if (!listId) throw new Error('链接里没有歌单 id');

  const listTask = retry(
    async () => {
      const { body } = await requestJson(`https://bd-api.kuwo.cn/api/service/playlist/${listId}/musicList?reqId=${reqId()}&source=${source}&pn=${page}&rn=${LIMIT_SONG}`, {
        headers: BD_HEADERS,
      });
      return body;
    },
    { network: true },
  );

  let infoTask: Promise<SonglistInfo | null> = Promise.resolve(null);
  if (source === '4') {
    infoTask = getBodianInfo(`https://bd-api.kuwo.cn/api/service/playlist/info/${listId}?reqId=${reqId()}&source=${source}`, (d) => ({
      name: d.name,
      img: d.pic ?? null,
      desc: d.description ?? null,
      author: d.creatorName ?? '',
      playCount: d.playNum == null ? undefined : String(d.playNum),
    }));
  } else if (source === '5') {
    infoTask = getBodianInfo(`https://bd-api.kuwo.cn/api/ucenter/users/pub/${uid ?? listId}?reqId=${reqId()}`, (d) => ({
      name: `${d.userInfo.nickname}喜欢的音乐`,
      img: d.userInfo.headImg ?? null,
      desc: '',
      author: d.userInfo.nickname ?? '',
      playCount: '',
    }));
  }

  const [listData, info] = await Promise.all([listTask, infoTask]);
  if (listData.code !== 200) throw new Error('获取波点歌单失败');
  return {
    list: listData.data.list.map((item: any) =>
      toMusicInfo({
        singer: item.artists.map((s: any) => s.name).join('、'),
        name: item.name,
        albumName: item.album,
        albumId: item.albumId,
        songmid: item.id,
        source: 'kw',
        interval: formatPlayTime(item.duration),
        img: item.albumPic,
        ...bodianQualities(item.audios),
      }),
    ),
    page,
    limit: Number(listData.data.pageSize),
    total: Number(listData.data.total),
    source: 'kw',
    info: info ?? EMPTY_INFO,
  };
}

// ---------------------------------------------------------------- 入口

export function getDetail(idOrLink: string, page: number): Promise<SonglistDetail> {
  if (idOrLink.includes('/bodian/')) return getBodian(idOrLink, page);
  if (/[?&:/]/.test(idOrLink)) return getDigest8(idOrLink.replace(LINK, '$1'), page);
  if (idOrLink.startsWith('digest-')) {
    const [digest, id] = idOrLink.split('__') as [string, string];
    switch (digest.replace('digest-', '')) {
      case '8':
        return getDigest8(id, page);
      case '13':
        return getAlbum(id, page);
      default:
        return getDigest5(id, page);
    }
  }
  return getDigest8(idOrLink, page);
}
