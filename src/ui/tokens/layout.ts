/**
 * 间距、尺寸、圆角 token。来源：DESIGN.md §7.4。
 */

export const space = {
  hair: 1,
  xxs: 2,
  xs: 4,
  s: 8,
  m: 12,
  l: 16,
  xl: 24,
  xxl: 32,
  xxxl: 40,
} as const;

export const layout = {
  /** 页面左右边距 */
  pagePad: 24,
  /** 顶部文字 tab 栏高度 */
  headerHeight: 56,
  /** tab 之间的间距 */
  tabGap: 24,
  /** 歌曲行 */
  rowHeight: 64,
  queueRowHeight: 62,
  rowCover: 44,
  rowGap: 14,
  /** mini 播放条 */
  mini: {
    height: 64,
    inset: 12,
    bottom: 26,
    thumb: 44,
    /** 唱片中心孔的直径、最内圈唱纹的直径 */
    discHole: 8,
    discGroove: 24,
    /**
     * 模糊（DESIGN.md §7.4）。expo-blur 的 intensity 同时决定模糊半径和底色的透明度：
     * 半径 = intensity / reduction，这里约 18，和示例一致；intensity 压低，让底色基本只来自 floating。
     */
    blur: { intensity: 30, reduction: 1.6 },
  },
  /** 播放页里各块到屏幕底部的距离 */
  player: {
    infoBottom: 196,
    seekBottom: 142,
    controlsBottom: 60,
    playButton: 68,
    skipButton: 64,
    /** 低清封面装裱尺寸 */
    printSize: 280,
  },
  /** 歌单墙 */
  wall: {
    columnGap: 12,
    rowGap: 26,
    heroAspect: 4 / 3,
  },
  /** 歌单详情顶部大图 */
  detailHero: 420,
  /** 封面低于这个像素时按低清处理（装裱显示） */
  lowResCover: 400,
} as const;

export const radius = {
  none: 0,
  thumb: 2,
  pill: 999,
} as const;

/** 发丝线宽度 */
export const hairline = 1;

/** 图标 */
export const icon = {
  stroke: 1.5,
  size: 22,
  small: 18,
} as const;
