import { describe, expect, it } from '@jest/globals';

import { appendPage, canLoadMore, emptyPaged, failPage } from '@/store/paging';

const key = (s: string) => s;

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
