/**
 * 颜色 token。来源：DESIGN.md §2.1 + §7.1（B 片）。
 * 对照示例：design/demos/b-physical.html 里的 CSS 变量。
 *
 * 规则：强调色只表示"当前 / 进行中"，不做装饰。
 */

export type ColorScheme = 'dark' | 'light';

export type Palette = {
  bg: string;
  surface: string;
  inkStrong: string;
  ink: string;
  inkBody: string;
  inkMuted: string;
  inkFaint: string;
  hair: string;
  hairStrong: string;
  accent: string;
  accentSoft: string;
  /** 半透明悬浮条（mini 条、提示条）的底色，配合小面积模糊 */
  floating: string;
  /** 底部面板下的遮罩 */
  scrim: string;
  /** 照片到背景的渐变：bg 的 RGB，不带透明度，用来拼 rgba */
  bgRgb: readonly [number, number, number];
  /** 暂停时压在封面上的黑色透明度 */
  pauseDim: number;
  /** 噪点层透明度 */
  grain: number;
};

export const palettes: Record<ColorScheme, Palette> = {
  dark: {
    bg: '#0b0b0c',
    surface: '#141312',
    inkStrong: '#f5f2eb',
    ink: '#ece8e1',
    inkBody: 'rgba(236, 232, 225, 0.86)',
    inkMuted: 'rgba(236, 232, 225, 0.62)',
    inkFaint: 'rgba(236, 232, 225, 0.38)',
    hair: 'rgba(236, 232, 225, 0.10)',
    hairStrong: 'rgba(236, 232, 225, 0.20)',
    accent: '#e0663a',
    accentSoft: 'rgba(224, 102, 58, 0.35)',
    floating: 'rgba(20, 19, 18, 0.80)',
    scrim: 'rgba(0, 0, 0, 0.50)',
    bgRgb: [11, 11, 12],
    pauseDim: 0.22,
    grain: 0.035,
  },
  light: {
    bg: '#f5f8fc',
    surface: '#ffffff',
    inkStrong: '#171413',
    ink: '#171413',
    inkBody: 'rgba(23, 20, 19, 0.86)',
    inkMuted: 'rgba(23, 20, 19, 0.64)',
    inkFaint: 'rgba(23, 20, 19, 0.40)',
    hair: 'rgba(18, 18, 18, 0.12)',
    hairStrong: 'rgba(18, 18, 18, 0.26)',
    accent: '#607a96',
    accentSoft: 'rgba(96, 122, 150, 0.30)',
    floating: 'rgba(255, 255, 255, 0.80)',
    scrim: 'rgba(23, 20, 19, 0.28)',
    bgRgb: [245, 248, 252],
    pauseDim: 0.1,
    grain: 0.03,
  },
};

/** 两套主题共用：压在照片暗部的文字和遮罩 */
export const photo = {
  onPhoto: '#f5f2eb',
  onPhotoMuted: 'rgba(245, 242, 235, 0.66)',
  /** 榜单卡片底部压暗 */
  shade: 'rgba(8, 8, 9, 0.72)',
  /** 播放页展开时，下层压暗的最大透明度（黑色） */
  playerDim: 0.66,
  /** 推入页下层压暗的最大透明度（黑色） */
  pushDim: 0.45,
} as const;

/**
 * 照片过渡到背景的渐变（播放页底部、歌单详情顶部大图）。
 * 用法：colors = stops.map(([, a]) => rgba(bgRgb, a))，locations = stops.map(([l]) => l)
 */
export const photoFade = {
  bottom: {
    height: 560,
    stops: [
      [0, 0],
      [0.34, 0.55],
      [0.58, 0.9],
      [0.78, 1],
    ],
  },
  top: {
    height: 150,
    stops: [
      [0, 0.55],
      [1, 0],
    ],
  },
} as const;

export function rgba([r, g, b]: readonly [number, number, number], a: number): string {
  return `rgba(${r}, ${g}, ${b}, ${a})`;
}
