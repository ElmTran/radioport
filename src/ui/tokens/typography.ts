/**
 * 字体和字号 token。来源：DESIGN.md §2.2 + §7.2、§7.3。
 *
 * 字体在构建时由 expo-font 配置插件内嵌（见 app.config.ts），
 * fontFamily 直接写插件里声明的 family 名。界面字体用系统默认（Roboto + Noto Sans SC），不内嵌。
 */
import type { TextStyle } from 'react-native';

export const fontFamily = {
  /** 霞鹜文楷 Screen：歌名、歌词、标题、tab */
  zh: 'LXGWWenKaiScreen',
  /** Source Serif 4：音源页西文大标题、专辑名斜体 */
  latin: 'SourceSerif4',
  /** 系统无衬线：按钮、设置项、小标签。undefined 表示用系统默认 */
  ui: undefined,
  /** JetBrains Mono：序号、时长、音质等读数 */
  mono: 'JetBrainsMono',
} as const;

export const fontSize = {
  titleXL: 40,
  titleL: 36,
  titleM: 32,
  lyric: 25,
  hero: 24,
  sheetTitle: 21,
  tab: 19,
  song: 17,
  miniSong: 15.5,
  body: 15,
  ui: 13,
  uiSmall: 12.5,
  meta: 10.5,
  kicker: 11,
  number: 10,
} as const;

/** 字距在 CSS 里是 em，RN 里是绝对值。用 em(字号, 比例) 换算 */
export function em(size: number, ratio: number): number {
  return Math.round(size * ratio * 100) / 100;
}

/** 文字层级预设。颜色不在这里，由使用处从 palette 取 */
export const type = {
  // 中文
  playerTitle: { fontFamily: fontFamily.zh, fontSize: fontSize.titleM, lineHeight: 37 },
  detailTitle: { fontFamily: fontFamily.zh, fontSize: fontSize.titleL, lineHeight: 40 },
  lyric: { fontFamily: fontFamily.zh, fontSize: fontSize.lyric, lineHeight: 34 },
  hero: { fontFamily: fontFamily.zh, fontSize: fontSize.hero, lineHeight: 31 },
  sheetTitle: { fontFamily: fontFamily.zh, fontSize: fontSize.sheetTitle, lineHeight: 26 },
  tab: { fontFamily: fontFamily.zh, fontSize: fontSize.tab, lineHeight: 24 },
  song: { fontFamily: fontFamily.zh, fontSize: fontSize.song, lineHeight: 21 },
  miniSong: { fontFamily: fontFamily.zh, fontSize: fontSize.miniSong, lineHeight: 19 },

  // 西文
  display: {
    fontFamily: fontFamily.latin,
    fontSize: fontSize.titleXL,
    lineHeight: 44,
    letterSpacing: em(fontSize.titleXL, -0.02),
  },
  album: { fontFamily: fontFamily.latin, fontStyle: 'italic', fontSize: 14, lineHeight: 18 },

  // 界面
  body: { fontFamily: fontFamily.ui, fontSize: fontSize.body, lineHeight: 21 },
  ui: { fontFamily: fontFamily.ui, fontSize: fontSize.ui, lineHeight: 17 },
  uiSmall: { fontFamily: fontFamily.ui, fontSize: fontSize.uiSmall, lineHeight: 16 },
  kicker: {
    fontFamily: fontFamily.ui,
    fontSize: fontSize.kicker,
    lineHeight: 16,
    letterSpacing: em(fontSize.kicker, 0.32),
    textTransform: 'uppercase',
  },

  // 读数（等宽）
  meta: {
    fontFamily: fontFamily.mono,
    fontSize: fontSize.meta,
    lineHeight: 14,
    letterSpacing: em(fontSize.meta, 0.14),
    textTransform: 'uppercase',
    fontVariant: ['tabular-nums'],
  },
  number: {
    fontFamily: fontFamily.mono,
    fontSize: fontSize.number,
    lineHeight: 14,
    letterSpacing: em(fontSize.number, 0.18),
    fontVariant: ['tabular-nums'],
  },
  duration: {
    fontFamily: fontFamily.mono,
    fontSize: fontSize.meta,
    lineHeight: 14,
    letterSpacing: em(fontSize.meta, 0.06),
    fontVariant: ['tabular-nums'],
  },
} as const satisfies Record<string, TextStyle>;

export type TypeVariant = keyof typeof type;
