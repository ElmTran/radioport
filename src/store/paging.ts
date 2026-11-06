/**
 * 分页列表的合并规则（搜索结果、歌单广场、歌单详情共用）。纯函数，不依赖 React，在 Node 里测试。
 */

export type PageResult<T> = { list: T[]; total: number; limit: number };

export type Paged<T> = {
  items: T[];
  /** 已经加载到第几页，0 表示还没加载 */
  page: number;
  total: number;
  loading: boolean;
  error: string | null;
  /** 没有更多了 */
  done: boolean;
};

export function emptyPaged<T>(loading: boolean): Paged<T> {
  return { items: [], page: 0, total: 0, loading, error: null, done: false };
}

/**
 * 合并新的一页。同一个 key 的条目只保留第一次出现的（平台翻页时偶尔会重复）。
 * 判断到底的条件：这页是空的、按 total 算已经到头，或者整页都是重复的（防止平台一直返回同一页时无限翻页）。
 */
export function appendPage<T>(s: Paged<T>, page: number, r: PageResult<T>, keyOf: (t: T) => string): Paged<T> {
  const seen = new Set(s.items.map(keyOf));
  const fresh = r.list.filter((t) => {
    const k = keyOf(t);
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
  const total = Number.isFinite(r.total) ? r.total : 0;
  const reachedTotal = total > 0 && (s.items.length + fresh.length >= total || page * r.limit >= total);
  return {
    items: [...s.items, ...fresh],
    page,
    total,
    loading: false,
    error: null,
    done: r.list.length === 0 || fresh.length === 0 || reachedTotal,
  };
}

export function failPage<T>(s: Paged<T>, error: unknown): Paged<T> {
  return { ...s, loading: false, error: error instanceof Error ? error.message : String(error) };
}

/** 把一个分页接口读完，最多 maxItems 条（收藏歌单、重新拉取时用） */
export async function collectPages<T>(fetchPage: (page: number) => Promise<PageResult<T>>, maxItems: number, keyOf: (t: T) => string): Promise<T[]> {
  let s = emptyPaged<T>(false);
  while (!s.done && s.items.length < maxItems) {
    const page = s.page + 1;
    s = appendPage(s, page, await fetchPage(page), keyOf);
  }
  return s.items.slice(0, maxItems);
}

/** 能不能再加载下一页 */
export const canLoadMore = <T>(s: Paged<T>): boolean => !s.loading && !s.done && !s.error;
