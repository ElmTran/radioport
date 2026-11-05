/**
 * 曲库 SDK 的统一接口（TECH.md §4）。五个平台各实现一份 MusicProvider，由 registry 按 source 取。
 *
 * 字段和 lx 的对应关系见 tests/fixtures/sdk/normalize.mjs：
 * 差分测试把 lx 的输出按那里的规则转成这些类型，再和我们的实现比较。
 */
import type { LyricInfo, MusicInfoOnline, OnlineSource } from '../types/music';

export type MusicPage = {
  list: MusicInfoOnline[];
  total: number;
  page: number;
  limit: number;
  source: OnlineSource;
};

/** 排行榜。getList 用的是 bangid，id 只用来做界面的 key */
export type Board = { id: string; name: string; bangid: string };

export type SonglistSort = { id: string; name: string };

export type SonglistTag = {
  id: string;
  name: string;
  parentId?: string;
  parentName?: string;
  source: OnlineSource;
};

export type SonglistTagGroup = { name: string; list: SonglistTag[] };

export type SonglistTags = {
  tags: SonglistTagGroup[];
  hotTags: SonglistTag[];
  source: OnlineSource;
};

export type SonglistItem = {
  id: string;
  name: string;
  author: string;
  img: string | null;
  desc: string | null;
  /** 已格式化，比如 1.2万 */
  playCount?: string;
  /** 歌曲数 */
  total?: number;
  time?: string;
  source: OnlineSource;
};

export type SonglistPage = {
  list: SonglistItem[];
  total: number;
  page: number;
  limit: number;
  source: OnlineSource;
};

export type SonglistInfo = {
  name: string;
  img: string | null;
  desc: string | null;
  author: string;
  playCount?: string;
};

export type SonglistDetail = MusicPage & { info: SonglistInfo };

export interface MusicProvider {
  readonly source: OnlineSource;
  /** 平台名，比如 酷我音乐 */
  readonly name: string;

  /** page 从 1 开始 */
  search(keyword: string, page: number, limit?: number): Promise<MusicPage>;
  /** 逐字歌词统一转成 lxlyric，格式见 src/core/lyric/parse.ts */
  getLyric(music: MusicInfoOnline): Promise<LyricInfo>;
  getPic(music: MusicInfoOnline): Promise<string | null>;

  leaderboard: {
    getBoards(): Promise<Board[]>;
    getList(bangid: string, page: number): Promise<MusicPage>;
  };

  songlist: {
    readonly sorts: SonglistSort[];
    getTags(): Promise<SonglistTags>;
    /** tagId 为 null 时取全部 */
    getList(sortId: string, tagId: string | null, page: number): Promise<SonglistPage>;
    /** id 可以是列表返回的 id，也可以是用户粘贴的歌单链接（PRD F3） */
    getDetail(idOrLink: string, page: number): Promise<SonglistDetail>;
  };

  hotSearch(): Promise<string[]>;
  tipSearch(keyword: string): Promise<string[]>;
}
