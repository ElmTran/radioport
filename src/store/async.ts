/**
 * 异步数据的两个 hook：单个值（热搜、榜单列表、歌单标签）和分页列表（搜索结果、歌单）。
 *
 * key 变了就重新加载；旧 key 的请求晚到时丢掉。key 为 null 表示不加载。
 * 状态和 key 存在一起，key 变化时在渲染里直接视为初始状态，不在 effect 里同步 setState。
 */
import { useCallback, useEffect, useEffectEvent, useRef, useState } from 'react';

import { appendPage, canLoadMore, emptyPaged, failPage, type Paged, type PageResult } from './paging';

export type Async<T> = { data: T | undefined; error: string | null; loading: boolean };

/** 会话内的结果缓存：切换平台再切回来不用重新请求 */
const memo = new Map<string, unknown>();

const message = (e: unknown) => (e instanceof Error ? e.message : String(e));

export function useAsync<T>(key: string | null, fn: () => Promise<T>, { cache = false } = {}): Async<T> & { retry(): void } {
  const [s, setS] = useState<{ key: string | null; attempt: number } & Async<T>>({ key: null, attempt: 0, data: undefined, error: null, loading: false });
  const [attempt, setAttempt] = useState(0);
  const run = useEffectEvent(() => fn());

  useEffect(() => {
    if (key === null || (cache && memo.has(key))) return;
    let alive = true;
    run().then(
      (data) => {
        if (cache) memo.set(key, data);
        if (alive) setS({ key, attempt, data, error: null, loading: false });
      },
      (e) => alive && setS({ key, attempt, data: undefined, error: message(e), loading: false }),
    );
    return () => {
      alive = false;
    };
  }, [key, cache, attempt]);

  const retry = useCallback(() => setAttempt((a) => a + 1), []);
  if (key === null) return { data: undefined, error: null, loading: false, retry };
  if (cache && memo.has(key)) return { data: memo.get(key) as T, error: null, loading: false, retry };
  if (s.key !== key || s.attempt !== attempt) return { data: undefined, error: null, loading: true, retry };
  return { data: s.data, error: s.error, loading: s.loading, retry };
}

export type PagedHandle<T> = Paged<T> & {
  /** 滚动到底时调用；正在加载、已经到底或出错时什么也不做 */
  loadMore(): void;
  /** 出错后重试当前这一页 */
  retry(): void;
  /** 把剩下的页都加载完（收藏歌单时用），最多 maxItems 条 */
  loadAll(maxItems: number): Promise<T[]>;
};

export function usePaged<T>(key: string | null, fetchPage: (page: number) => Promise<PageResult<T>>, keyOf: (t: T) => string): PagedHandle<T> {
  const [s, setS] = useState<{ key: string | null } & Paged<T>>({ key: null, ...emptyPaged<T>(false) });
  /** 每发一次请求加一；返回时不是最新的那次就丢掉（key 已经变了，或者又发了新请求） */
  const seq = useRef(0);

  const current: Paged<T> = s.key === key ? s : emptyPaged<T>(key !== null);

  const run = (k: string, base: Paged<T>, page: number) => {
    const t = ++seq.current;
    fetchPage(page).then(
      (r) => t === seq.current && setS({ key: k, ...appendPage(base, page, r, keyOf) }),
      (e) => t === seq.current && setS({ key: k, ...failPage(base, e) }),
    );
  };

  // 第一页：key 变化时加载。setState 只在请求返回后发生
  const first = useEffectEvent((k: string) => run(k, emptyPaged<T>(true), 1));
  useEffect(() => {
    if (key !== null) first(key);
    else seq.current++;
  }, [key]);

  const loadMore = () => {
    if (key === null || !canLoadMore(current) || current.page === 0) return;
    const base = { ...current, loading: true };
    setS({ key, ...base });
    run(key, base, current.page + 1);
  };

  const retry = () => {
    if (key === null || current.loading) return;
    const base = { ...current, loading: true, error: null };
    setS({ key, ...base });
    run(key, base, current.page + 1);
  };

  const loadAll = async (maxItems: number): Promise<T[]> => {
    let state = current;
    while (!state.done && state.items.length < maxItems) {
      const page = state.page + 1;
      state = appendPage(state, page, await fetchPage(page), keyOf);
    }
    return state.items.slice(0, maxItems);
  };

  return { ...current, loadMore, retry, loadAll };
}

/** ScrollView 的 onScroll：离底部不到一屏时加载下一页 */
export function nearBottom(e: { nativeEvent: { contentOffset: { y: number }; contentSize: { height: number }; layoutMeasurement: { height: number } } }): boolean {
  const { contentOffset, contentSize, layoutMeasurement } = e.nativeEvent;
  return contentOffset.y + layoutMeasurement.height >= contentSize.height - layoutMeasurement.height;
}
