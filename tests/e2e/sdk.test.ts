/**
 * 曲库 SDK 冒烟（TECH.md §6）：访问真实网络，RADIOPORT_E2E=1 才跑。
 * 平台接口变动后先跑这个定位问题。单跑一个平台：
 *
 *   RADIOPORT_E2E=1 npx jest tests/e2e/sdk.test.ts -t kw
 */
import { beforeAll, describe, expect, it } from '@jest/globals';

import { setPlatform } from '@/core/platform';
import { getProvider } from '@/core/sdk/registry';
import type { MusicPage, SonglistPage } from '@/core/sdk/types';
import { ONLINE_SOURCES, type OnlineSource } from '@/core/types/music';

import { createNodePlatform } from '../support/node-platform';

const E2E = process.env.RADIOPORT_E2E === '1';
const d = E2E ? describe : describe.skip;
const TIMEOUT = 60000;

/** 平台已经下线的联想接口（2026-11-05：咪咕的 v3 suggest 跳到 v5 首页，lx 也失败） */
const TIP_SEARCH_GONE: OnlineSource[] = ['mg'];

/** 每个平台有把握能搜到、且带歌词的关键词 */
const KEYWORDS: Record<OnlineSource, string> = {
  kw: '富士山下 陈奕迅',
  kg: '富士山下 陈奕迅',
  tx: '晴天 周杰伦',
  wy: '富士山下 陈奕迅',
  mg: '夜空中最亮的星 逃跑计划',
};

const expectSongs = (page: MusicPage, source: OnlineSource) => {
  expect(page.list.length).toBeGreaterThan(0);
  const m = page.list[0]!;
  expect(m.source).toBe(source);
  expect(m.name).toBeTruthy();
  expect(m.id).toBeTruthy();
  expect(page.total).toBeGreaterThan(0);
};

d('曲库 SDK 冒烟', () => {
  beforeAll(() => {
    setPlatform(createNodePlatform());
  });

  describe.each(ONLINE_SOURCES.map((s) => [s] as const))('%s', (source) => {
    const p = getProvider(source);

    it(
      `${source} 搜索、歌词、封面`,
      async () => {
        const page = await p.search(KEYWORDS[source], 1, 10);
        expectSongs(page, source);
        const lyric = await p.getLyric(page.list[0]!);
        expect(lyric.lyric).toMatch(/\[\d{1,3}:\d/);
        console.log(source, '歌词', lyric.lyric.length, '字，翻译', !!lyric.tlyric, '逐字', !!lyric.lxlyric);
        const pic = await p.getPic(page.list[0]!);
        console.log(source, '封面', pic);
      },
      TIMEOUT,
    );

    it(
      `${source} 榜单`,
      async () => {
        const boards = await p.leaderboard.getBoards();
        expect(boards.length).toBeGreaterThan(0);
        const page = await p.leaderboard.getList(boards[0]!.bangid, 1);
        expectSongs(page, source);
      },
      TIMEOUT,
    );

    it(
      `${source} 歌单`,
      async () => {
        expect(p.songlist.sorts.length).toBeGreaterThan(0);
        const tags = await p.songlist.getTags();
        expect(tags.tags.length).toBeGreaterThan(0);
        const list: SonglistPage = await p.songlist.getList(p.songlist.sorts[0]!.id, null, 1);
        expect(list.list.length).toBeGreaterThan(0);
        const detail = await p.songlist.getDetail(list.list[0]!.id, 1);
        expectSongs(detail, source);
        expect(detail.info.name).toBeTruthy();
      },
      TIMEOUT,
    );

    it(
      `${source} 热搜和联想`,
      async () => {
        const hot = await p.hotSearch();
        expect(hot.length).toBeGreaterThan(0);
        if (TIP_SEARCH_GONE.includes(source)) {
          // 接口已下线：确认它确实还是失败的，哪天恢复了这里会提醒
          await expect(p.tipSearch('周杰伦')).rejects.toThrow();
          return;
        }
        const tips = await p.tipSearch('周杰伦');
        expect(tips.length).toBeGreaterThan(0);
      },
      TIMEOUT,
    );
  });
});
