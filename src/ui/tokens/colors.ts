/**
 * 颜色 token。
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
  /** 页面里的卡片（设置分组、音源条目）：比背景亮一点的半透明底 */
  card: string;
  /** 卡片和玻璃层的描边，比 hair 更淡 */
  cardEdge: string;
  /** 磨砂玻璃（面板、对话框、提示条）叠在模糊上面的底色 */
  glass: string;
  /** mini 播放条叠在模糊上的通透毛玻璃底色（比 glass 更透，不靠边框显形） */
  miniGlass: string;
  /** mini 播放条里模糊封面透色层的透明度（让毛玻璃随封面带出一点主题色，又不抢文字对比度） */
  miniCoverTint: number;
  /** 玻璃和卡片顶部的一道反光，从这个颜色渐变到透明 */
  sheen: string;
  /** 卡片阴影（boxShadow 写法） */
  shadowCard: string;
  /** 悬浮层阴影：面板、对话框 */
  shadowFloat: string;
  /** mini 播放条的轻投影，比 shadowFloat 更克制 */
  shadowMini: string;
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
    card: 'rgba(236, 232, 225, 0.045)',
    cardEdge: 'rgba(236, 232, 225, 0.08)',
    glass: 'rgba(24, 23, 22, 0.62)',
    miniGlass: 'rgba(34, 33, 32, 0.38)',
    miniCoverTint: 0.34,
    sheen: 'rgba(255, 255, 255, 0.07)',
    shadowCard: '0px 10px 28px -8px rgba(0, 0, 0, 0.7)',
    shadowFloat: '0px 18px 44px -10px rgba(0, 0, 0, 0.75)',
    shadowMini: '0px 8px 22px -12px rgba(0, 0, 0, 0.38)',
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
    card: 'rgba(255, 255, 255, 0.74)',
    cardEdge: 'rgba(18, 18, 18, 0.06)',
    glass: 'rgba(255, 255, 255, 0.66)',
    miniGlass: 'rgba(255, 255, 255, 0.50)',
    miniCoverTint: 0.22,
    sheen: 'rgba(255, 255, 255, 0.7)',
    shadowCard: '0px 10px 26px -10px rgba(40, 52, 70, 0.22)',
    shadowFloat: '0px 18px 44px -12px rgba(40, 52, 70, 0.3)',
    shadowMini: '0px 8px 20px -12px rgba(40, 52, 70, 0.14)',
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
