/**
 * 图标：1.5px 细线、圆头，Lucide 风格（Lucide 为 ISC 许可）。
 * 能用文字的地方就不用图标。
 */
import Svg, { Circle, Path, Rect } from 'react-native-svg';

import { useTheme } from '../theme';
import { icon as iconToken, type Palette } from '../tokens';

const paths = {
  play: ['M6 3l14 9-14 9z'],
  prev: ['M19 20 9 12l10-8z', 'M5 19V5'],
  next: ['m5 4 10 8-10 8z', 'M19 5v14'],
  search: ['m20.5 20.5-4.2-4.2'],
  x: ['M18 6 6 18', 'm6 6 12 12'],
  down: ['m6 9 6 6 6-6'],
  up: ['m18 15-6-6-6 6'],
  left: ['m15 18-6-6 6-6'],
  right: ['m9 18 6-6-6-6'],
  queue: ['M21 15V6', 'M18.5 18a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5Z', 'M12 12H3', 'M16 6H3', 'M12 18H3'],
  repeat: ['m17 2 4 4-4 4', 'M3 11v-1a4 4 0 0 1 4-4h14', 'm7 22-4-4 4-4', 'M21 13v1a4 4 0 0 1-4 4H3'],
  repeat1: ['m17 2 4 4-4 4', 'M3 11v-1a4 4 0 0 1 4-4h14', 'm7 22-4-4 4-4', 'M21 13v1a4 4 0 0 1-4 4H3', 'M11 10h1v4'],
  shuffle: [
    'm18 14 4 4-4 4',
    'm18 2 4 4-4 4',
    'M2 18h1.97a4 4 0 0 0 3.3-1.7l5.45-7.6a4 4 0 0 1 3.3-1.7H22',
    'M2 6h1.97a4 4 0 0 1 3.6 2.2',
    'M22 18h-6.04a4 4 0 0 1-3.3-1.8l-.36-.45',
  ],
  sequence: ['M3 6h13', 'M3 12h9', 'M3 18h13', 'm18 15 3 3-3 3'],
  swap: ['m16 3 4 4-4 4', 'M20 7H4', 'm8 21-4-4 4-4', 'M4 17h16'],
  plus: ['M5 12h14', 'M12 5v14'],
  heart: [
    'M19 14c1.49-1.46 3-3.21 3-5.5A5.5 5.5 0 0 0 16.5 3c-1.76 0-3 .5-4.5 2-1.5-1.5-2.74-2-4.5-2A5.5 5.5 0 0 0 2 8.5c0 2.3 1.5 4.05 3 5.5l7 7Z',
  ],
  trash: ['M3 6h18', 'M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6', 'M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2'],
  check: ['M20 6 9 17l-5-5'],
  edit: [
    'M21.174 6.812a1 1 0 0 0-3.986-3.987L3.842 16.174a2 2 0 0 0-.5.83l-1.321 4.352a.5.5 0 0 0 .623.622l4.353-1.32a2 2 0 0 0 .83-.497z',
    'm15 5 4 4',
  ],
  refresh: [
    'M3 12a9 9 0 0 1 9-9 9.75 9.75 0 0 1 6.74 2.74L21 8',
    'M21 3v5h-5',
    'M21 12a9 9 0 0 1-9 9 9.75 9.75 0 0 1-6.74-2.74L3 16',
    'M8 16H3v5',
  ],
  link: [
    'M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71',
    'M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71',
  ],
  file: [
    'M15 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7Z',
    'M14 2v4a2 2 0 0 0 2 2h4',
    'M12 12v6',
    'M9 15h6',
  ],
  alert: ['M12 8v4', 'M12 16h.01'],
  clock: ['M12 6v6l4 2'],
} as const;

/** 除了 paths 里的纯路径，这几个带圆或矩形 */
const extras = {
  pause: (
    <>
      <Rect x={6} y={4} width={4} height={16} rx={1} />
      <Rect x={14} y={4} width={4} height={16} rx={1} />
    </>
  ),
  search: <Circle cx={11} cy={11} r={7.5} />,
  more: (
    <>
      <Circle cx={12} cy={12} r={1} />
      <Circle cx={19} cy={12} r={1} />
      <Circle cx={5} cy={12} r={1} />
    </>
  ),
  grip: (
    <>
      {[9, 15].flatMap((cx) => [6, 12, 18].map((cy) => <Circle key={`${cx}-${cy}`} cx={cx} cy={cy} r={1} />))}
    </>
  ),
  alert: <Circle cx={12} cy={12} r={10} />,
  clock: <Circle cx={12} cy={12} r={10} />,
} as const;

export type IconName = keyof typeof paths | keyof typeof extras;

type Props = {
  name: IconName;
  size?: number;
  ink?: keyof Pick<Palette, 'inkStrong' | 'ink' | 'inkMuted' | 'inkFaint' | 'accent'>;
  /** 直接指定颜色，比如压在照片上的 photo.onPhoto */
  color?: string;
  /** 实心（比如已经喜欢的心） */
  filled?: boolean;
};

export function Icon({ name, size = iconToken.size, ink = 'inkStrong', color, filled }: Props) {
  const { colors } = useTheme();
  const stroke = color ?? colors[ink];
  const d: readonly string[] = name in paths ? paths[name as keyof typeof paths] : [];
  return (
    <Svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill={filled ? stroke : 'none'}
      stroke={stroke}
      strokeWidth={iconToken.stroke}
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      {name in extras ? extras[name as keyof typeof extras] : null}
      {d.map((p) => (
        <Path key={p} d={p} />
      ))}
    </Svg>
  );
}
