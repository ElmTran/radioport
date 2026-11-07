/**
 * 动效 token。来源：DESIGN.md §2.4 + §7.5（M2 跟手）。
 * 对照示例：design/demos/b-physical.html 的 Spring 类和 gesture() 接线。
 *
 * 这里只放数据，不 import Reanimated，方便在 Node 里测试。
 * 使用处把 curve 交给 Easing.bezier(...curve)，把 spring 交给 withSpring。
 */

/** 主曲线 cubic-bezier(0.2, 0.8, 0.2, 1) */
export const curve = [0.2, 0.8, 0.2, 1] as const;

export const duration = {
  /** 颜色变化、按压反馈 */
  press: 160,
  /** 小位移 */
  move: 320,
  /** 展开、切页 */
  open: 520,
  /** 首屏入场编排 */
  intro: 900,
} as const;

export type SpringParams = { stiffness: number; damping: number; mass: number };

export const spring = {
  /** 主弹簧：mini↔播放页、切歌、tab 翻页、推入页、面板。阻尼比约 0.99，基本不回弹 */
  main: { stiffness: 260, damping: 32, mass: 1 },
  /** 歌词滚动。阻尼比约 1.0 */
  lyric: { stiffness: 120, damping: 22, mass: 1 },
} as const satisfies Record<string, SpringParams>;

/** 阻尼比 ζ = c / (2√(km))，用来检查"基本不回弹" */
export function dampingRatio({ stiffness, damping, mass }: SpringParams): number {
  return damping / (2 * Math.sqrt(stiffness * mass));
}

/**
 * 松手判定。速度单位 px/ms（和示例一致；RNGH 给的是 px/s，用之前除以 1000）。
 * 规则：|速度| 超过 velocity 就按方向完成，否则按 position 决定。
 */
export const release = {
  /** mini 上拉展开播放页：手指走 travel 像素 = 完全展开 */
  openPlayer: { travel: 560, velocity: 0.35, position: 0.35 },
  /** 播放页下拉收起：进度低于 position 就收起 */
  closePlayer: { travel: 560, velocity: 0.35, position: 0.6 },
  /** 播放页上拉看歌词 */
  lyrics: { travel: 420, velocity: 0.3, position: 0.5 },
  /** 播放页左右切歌：位置阈值是像素；反向速度超过 reverse 时不切 */
  swipeTrack: { velocity: 0.45, distance: 100, reverse: 0.2 },
  /** mini 条左右切歌 */
  miniSwipe: { velocity: 0.4, distance: 70, follow: 0.7, exit: 180 },
  /**
   * 列表行左右滑（左滑喜欢、右滑移除）：拖过 distance 像素算数，超过以后橡皮筋；
   * 快甩时 velocity 以上、且至少拖了 distance 的 1/3 也算。屏幕左边 edge 像素不归行管，留给右滑返回
   */
  swipeRow: { distance: 72, velocity: 0.5, edge: 24 },
  /** 推入页右滑返回 */
  pushBack: { velocity: 0.4, position: 0.5 },
  /** 底部面板下拉关闭：进度低于 position 就关闭 */
  sheet: { velocity: 0.35, position: 0.65 },
  /** tab 翻页：按速度投射这么多秒后取整 */
  pager: { projection: 0.18 },
  /** 认领手势前的最小位移 */
  slop: 8,
} as const;

/** 超出范围时的橡皮筋阻尼系数 */
export const rubberBand = 0.35;

/** 各交互的编排参数 */
export const choreography = {
  /** I1 首屏入场 */
  intro: {
    photoFade: 760,
    rise: 560,
    riseDistance: 18,
    stagger: 50,
    firstDelay: 80,
    maxItems: 6,
    miniDelay: 480,
    miniRise: 24,
  },
  /**
   * I3 展开：下层缩小到 1 - underScale；文字在进度 uiStart 之后才淡入；
   * mini 唱片是圆的，长不成方形的整屏封面，在进度 thumbFade 之前和封面交叉淡化
   */
  expand: { underScale: 0.05, uiStart: 0.55, thumbFade: 0.08 },
  /**
   * I4 切歌（交叉淡化）：文字跟手的比例，要切到的那首从 1 + incomingZoom 落回原大；
   * 按钮切歌时上一首淡出的时长（减少动效时 fadeReduced）
   */
  swipe: { textFollow: 0.3, incomingZoom: 0.06, fade: 420, fadeReduced: 160 },
  /** 上拉歌词：封面放大比例、上移距离 */
  lyrics: { coverZoom: 0.06, coverLift: 36, lyricRise: 60 },
  /** mini 条的唱片：转一圈的时长（真实黑胶 1.8 秒一圈，太快，看着晕） */
  disc: { period: 12000 },
  /** Ken Burns：放大到 1 + zoom，平移范围（占边长比例），单程时长 */
  kenBurns: { zoom: 0.1, pan: 0.024, period: 26000 },
  /** 列表视差：裁切框上下各留 overscan，按离视口中心的比例反向平移 */
  listParallax: { overscan: 0.07 },
  /** 推入页：下层反向平移比例 */
  push: { underParallax: 0.28 },
  /** 正在播放的三根竖条 */
  bars: { from: 0.25, to: 1, periods: [900, 760, 1040], offsets: [0, -300, -620] },
  /** 加载中的小唱片转一圈的时长、进度条光带扫一遍的时长 */
  loading: { spin: 1400, scan: 1100, scanWidth: 72 },
  /**
   * 3D（2026-11-07 用户要的“炫酷的 3D 效果”）。都只用 transform 的 perspective 和 rotate，不用 WebGL。
   * perspective 是视点到屏幕的距离（dp），越小透视越强。
   */
  depth: {
    /** 按住封面卡片：朝手指那边倾斜，最多 maxTilt 度，同时缩小到 1 - press */
    tilt: { maxTilt: 8, press: 0.03, perspective: 800 },
    /** 按住播放页的大封面：图层倾斜，放大 zoom 盖住倾斜后露出的边 */
    coverTilt: { maxTilt: 5, zoom: 0.05, perspective: 1200 },
    /** 歌词滚筒：半径占歌词区高度的比例，离开中心的行转开、变暗 */
    drum: { radius: 0.42, perspective: 900 },
    /** 卡片长按翻面 */
    flip: { perspective: 1000 },
  },
} as const;

/** 减少动效：位移改为瞬时到位，只保留不超过这个时长的淡入淡出 */
export const reducedMotionFade = duration.press;
