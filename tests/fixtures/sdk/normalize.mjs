/**
 * lx 的输出 → src/core/sdk/types.ts 的形状。
 * 这是 lx 和我们接口之间唯一的映射表：字段改名、数字和字符串的统一都在这里。
 */
const str = (v) => (v == null ? undefined : String(v));
const num = (v) => (v == null ? undefined : Number(v));

export function normalizers(toNew) {
  const page = (o, pageArg) => ({
    list: o.list.map((m) => toNew(m)),
    total: num(o.total),
    page: num(o.page ?? pageArg),
    limit: num(o.limit),
    source: o.source,
  });

  const songlistItem = (i) => ({
    id: String(i.id),
    name: i.name,
    author: i.author ?? '',
    img: i.img ?? null,
    desc: i.desc ?? null,
    playCount: str(i.play_count),
    total: num(i.total),
    time: i.time || undefined,
    source: i.source,
  });

  const tag = (t) => ({
    id: String(t.id),
    name: t.name,
    parentId: str(t.parent_id),
    parentName: str(t.parent_name),
    source: t.source,
  });

  return {
    search: (o, [, pageArg]) => page(o, pageArg),
    getLyric: (o) => ({ lyric: o.lyric, tlyric: o.tlyric, rlyric: o.rlyric, lxlyric: o.lxlyric }),
    getPic: (o) => o ?? null,
    'leaderboard.getBoards': (o) => o.list.map((b) => ({ id: String(b.id), name: b.name, bangid: String(b.bangid) })),
    'leaderboard.getList': (o, [, pageArg]) => page(o, pageArg),
    'songlist.sorts': (list) => list.map((s) => ({ id: String(s.id), name: s.name })),
    'songlist.getTags': (o) => ({
      tags: o.tags.map((g) => ({ name: g.name, list: g.list.map(tag) })),
      hotTags: o.hotTag.map(tag),
      source: o.source,
    }),
    'songlist.getList': (o, [, , pageArg]) => ({
      list: o.list.map(songlistItem),
      total: num(o.total),
      page: num(o.page ?? pageArg),
      limit: num(o.limit),
      source: o.source,
    }),
    'songlist.getDetail': (o, [, pageArg]) => ({
      ...page(o, pageArg),
      info: {
        name: o.info.name,
        img: o.info.img ?? null,
        desc: o.info.desc ?? null,
        author: o.info.author ?? '',
        playCount: str(o.info.play_count),
      },
    }),
    hotSearch: (o) => o.list,
    tipSearch: (o) => o,
  };
}
