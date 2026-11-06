import { describe, expect, it } from '@jest/globals';

import { appendPage, canLoadMore, collectPages, emptyPaged, failPage } from '@/store/paging';

const key = (s: string) => s;

describe('collectPages', () => {
  const pages = (all: string[][], total: number) => async (page: number) => ({ list: all[page - 1] ?? [], total, limit: 2 });

  it('读到 total 为止', async () => {
    await expect(collectPages(pages([['a', 'b'], ['c']], 3), 100, key)).resolves.toEqual(['a', 'b', 'c']);
  });

  it('不超过 maxItems', async () => {
    await expect(collectPages(pages([['a', 'b'], ['c', 'd'], ['e']], 5), 3, key)).resolves.toEqual(['a', 'b', 'c']);
  });

  it('平台一直返回同一页时会停下，不会无限翻页', async () => {
    await expect(collectPages(async () => ({ list: ['a', 'b'], total: 0, limit: 2 }), 100, key)).resolves.toEqual(['a', 'b']);
  });

  it('某一页失败时整个失败', async () => {
    const f = async (page: number) => {
      if (page === 2) throw new Error('网络错误');
      return { list: ['a', 'b'], total: 4, limit: 2 };
    };
    await expect(collectPages(f, 100, key)).rejects.toThrow('网络错误');
  });
});

describe('分页合并', () => {
  it('按页追加，按 total 判断到底', () => {
    let s = appendPage(emptyPaged<string>(true), 1, { list: ['a', 'b'], total: 3, limit: 2 }, key);
    expect(s).toMatchObject({ items: ['a', 'b'], page: 1, total: 3, loading: false, done: false });
    expect(canLoadMore(s)).toBe(true);
    s = appendPage(s, 2, { list: ['c'], total: 3, limit: 2 }, key);
    expect(s).toMatchObject({ items: ['a', 'b', 'c'], page: 2, done: true });
    expect(canLoadMore(s)).toBe(false);
  });

  it('翻页重复的条目去掉；整页重复就当作到底', () => {
    let s = appendPage(emptyPaged<string>(true), 1, { list: ['a', 'b'], total: 100, limit: 2 }, key);
    s = appendPage(s, 2, { list: ['b', 'c'], total: 100, limit: 2 }, key);
    expect(s.items).toEqual(['a', 'b', 'c']);
    expect(s.done).toBe(false);
    s = appendPage(s, 3, { list: ['a', 'c'], total: 100, limit: 2 }, key);
    expect(s.done).toBe(true);
  });

  it('空页、total 不可信（0、NaN）时', () => {
    expect(appendPage(emptyPaged<string>(true), 1, { list: [], total: 0, limit: 30 }, key).done).toBe(true);
    const s = appendPage(emptyPaged<string>(true), 1, { list: ['a'], total: NaN, limit: 30 }, key);
    expect(s).toMatchObject({ total: 0, done: false });
  });

  it('按页码算也能到底（平台给的 total 比实际条目多）', () => {
    const s = appendPage(emptyPaged<string>(true), 1, { list: ['a', 'b'], total: 1000, limit: 1000 }, key);
    expect(s.done).toBe(true);
  });

  it('失败后保留已有条目，不能自动加载下一页', () => {
    const s = failPage(appendPage(emptyPaged<string>(true), 1, { list: ['a'], total: 9, limit: 1 }, key), new Error('网络错误'));
    expect(s).toMatchObject({ items: ['a'], error: '网络错误', loading: false });
    expect(canLoadMore(s)).toBe(false);
  });
});
