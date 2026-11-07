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
  /**
   * 磨砂玻璃（面板、对话框、提示条）：模糊半径 = intensity / reduction，约 30，比 mini 条更“磨”。
   * backdropRadius 是盖在播放页上时，一次性模糊封面用的半径。
   */
  glass: { intensity: 48, reduction: 1.6, backdropRadius: 40 },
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

/**
 * 圆角（2026-11-07 用户决定：全直角太硬，改成稍微圆角）。
 * 整屏的封面和歌单详情顶部大图仍然是 0：它们贴着屏幕边。
 */
export const radius = {
  none: 0,
  /** 音质标记这类小框 */
  badge: 4,
  /** 列表里的小封面 */
  thumb: 6,
  /** 歌单墙、榜单、歌单广场的封面卡片，设置分组 */
  card: 14,
  /** 底部面板的上沿、对话框 */
  panel: 22,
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
