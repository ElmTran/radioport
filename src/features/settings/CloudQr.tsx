/**
 * 云端转存页的两个全屏浮层：扫码导入 R2 配置、给另一台手机显示配置二维码。
 *
 * 二维码直接用 qrcode 算出的模块矩阵画成一行行的 View，不引入 SVG 渲染或别的组件库。
 * 二维码一律黑码白底、四周留白：深色主题下反色的二维码不少扫码器认不出来。
 */
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { BackHandler, Linking, StyleSheet, useWindowDimensions, View } from 'react-native';
import { CameraView, useCameraPermissions } from 'expo-camera';
import QRCode from 'qrcode';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { decodeR2Share, encodeR2Share, type R2Config } from '@/core/cloud';
import { Icon, Kicker, Pressable, Text } from '@/ui/components';
import { useTheme } from '@/ui/theme';
import { hairline, layout, radius, space } from '@/ui/tokens';

/** 二维码四周的留白，单位是模块（规范建议 4） */
const QUIET_MODULES = 4;
/** 扫码取景框占屏幕宽度的比例 */
const FRAME_RATIO = 0.68;
/** 二维码占屏幕宽度的比例 */
const QR_RATIO = 0.78;
/** 二维码必须黑白，不跟主题走（见文件头） */
const QR_DARK = '#000000';
const QR_LIGHT = '#ffffff';

// ---------------------------------------------------------------- 二维码

/** 每一行把连续的深色模块合并成一段，一行最多几十个 View，比逐个画快得多 */
function rowRuns(matrix: QRCode.BitMatrix): [number, number][][] {
  const rows: [number, number][][] = [];
  for (let r = 0; r < matrix.size; r++) {
    const runs: [number, number][] = [];
    let start = -1;
    for (let c = 0; c <= matrix.size; c++) {
      const dark = c < matrix.size && matrix.get(r, c) === 1;
      if (dark && start < 0) start = c;
      if (!dark && start >= 0) {
        runs.push([start, c - start]);
        start = -1;
      }
    }
    rows.push(runs);
  }
  return rows;
}

function QrMatrix({ text, size }: { text: string; size: number }) {
  const { modules, rows } = useMemo(() => {
    // 密钥一共 100 多个字符，M 级纠错完全放得下，模块也不会太密
    const qr = QRCode.create(text, { errorCorrectionLevel: 'M' });
    return { modules: qr.modules.size, rows: rowRuns(qr.modules) };
  }, [text]);
  const cell = Math.floor(size / (modules + QUIET_MODULES * 2));
  const pad = cell * QUIET_MODULES;
  return (
    <View style={{ width: cell * modules + pad * 2, padding: pad, backgroundColor: QR_LIGHT }}>
      {rows.map((runs, r) => (
        <View key={r} style={{ height: cell }}>
          {runs.map(([start, len]) => (
            <View key={start} style={{ position: 'absolute', left: start * cell, width: len * cell, height: cell, backgroundColor: QR_DARK }} />
          ))}
        </View>
      ))}
    </View>
  );
}

// ---------------------------------------------------------------- 外框

function Overlay({ kicker, title, onClose, children }: { kicker: string; title: string; onClose: () => void; children: ReactNode }) {
  const insets = useSafeAreaInsets();
  const { colors } = useTheme();

  useEffect(() => {
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      onClose();
      return true;
    });
    return () => sub.remove();
  }, [onClose]);

  return (
    <View style={[StyleSheet.absoluteFill, { backgroundColor: colors.bg }]}>
      <View style={[styles.head, { paddingTop: insets.top + layout.headerHeight + space.l }]}>
        <Kicker>{kicker}</Kicker>
        <Text variant="detailTitle" ink="inkStrong" style={styles.title}>
          {title}
        </Text>
      </View>
      {children}
      <View style={[styles.bar, { top: insets.top }]}>
        <Pressable onPress={onClose} style={styles.back} accessibilityRole="button" accessibilityLabel="关闭">
          <Icon name="x" />
        </Pressable>
      </View>
    </View>
  );
}

// ---------------------------------------------------------------- 显示二维码

/** 给另一台手机扫：显示当前保存的配置 */
export function ShareQrOverlay({ config, onClose }: { config: R2Config; onClose: () => void }) {
  const { width } = useWindowDimensions();
  const text = useMemo(() => encodeR2Share(config), [config]);
  return (
    <Overlay kicker="云端转存 · 分享配置" title="用另一台手机扫码" onClose={onClose}>
      <View style={styles.center}>
        <QrMatrix text={text} size={Math.round(width * QR_RATIO)} />
        <Text variant="ui" ink="inkMuted" style={styles.note}>
          在另一台手机的「设置 · 云端转存」里点「扫码导入」。
        </Text>
        <Text variant="uiSmall" ink="accent" style={styles.note}>
          二维码里有完整的密钥，拿到它就能读写你的存储桶。别截图发到聊天里，用完马上关掉。
        </Text>
      </View>
    </Overlay>
  );
}

// ---------------------------------------------------------------- 扫码

/** 扫到 Radioport 的配置二维码后交给 onScanned；扫到别的二维码时提示原因，继续扫 */
export function ScanQrOverlay({ onScanned, onClose }: { onScanned: (config: R2Config) => void; onClose: () => void }) {
  const { width } = useWindowDimensions();
  const { colors } = useTheme();
  const [permission, requestPermission] = useCameraPermissions();
  const [hint, setHint] = useState<string | null>(null);
  // 相机每秒回调很多次：扫到一次就锁住，免得重复导入；扫错了只记最后一次，提示不闪
  const done = useRef(false);
  const lastBad = useRef('');

  const frame = Math.round(width * FRAME_RATIO);

  const onBarcode = ({ data }: { data: string }) => {
    if (done.current) return;
    const res = decodeR2Share(data);
    if (res.ok) {
      done.current = true;
      onScanned(res.config);
      return;
    }
    if (data !== lastBad.current) {
      lastBad.current = data;
      setHint(res.error);
    }
  };

  let body: ReactNode;
  if (!permission) {
    body = null;
  } else if (!permission.granted) {
    body = (
      <View style={styles.center}>
        <Text variant="ui" ink="inkMuted" style={styles.note}>
          扫码需要用相机。只用来识别二维码，不拍照、不保存画面。
        </Text>
        <Pressable
          onPress={() => (permission.canAskAgain ? void requestPermission() : void Linking.openSettings())}
          style={[styles.pill, { borderColor: colors.hairStrong }]}
          accessibilityRole="button"
        >
          <Text variant="ui" ink="inkStrong">
            {permission.canAskAgain ? '允许使用相机' : '去系统设置里打开相机权限'}
          </Text>
        </Pressable>
      </View>
    );
  } else {
    body = (
      <View style={styles.center}>
        <View style={[styles.frame, { width: frame, height: frame, borderColor: colors.hairStrong }]}>
          <CameraView style={StyleSheet.absoluteFill} facing="back" barcodeScannerSettings={{ barcodeTypes: ['qr'] }} onBarcodeScanned={onBarcode} />
        </View>
        <Text variant="ui" ink={hint ? 'accent' : 'inkMuted'} style={styles.note}>
          {hint ?? '对准另一台手机「分享配置」里显示的二维码，或电脑上生成的二维码。'}
        </Text>
      </View>
    );
  }

  return (
    <Overlay kicker="云端转存 · 扫码导入" title="扫描配置二维码" onClose={onClose}>
      {body}
    </Overlay>
  );
}

const styles = StyleSheet.create({
  head: { paddingHorizontal: layout.pagePad, paddingBottom: space.s },
  title: { marginTop: space.s },
  bar: { position: 'absolute', left: space.s, height: layout.headerHeight, justifyContent: 'center' },
  back: { width: space.xxxl + space.xs, height: space.xxxl + space.xs, alignItems: 'center', justifyContent: 'center' },
  center: { alignItems: 'center', paddingHorizontal: layout.pagePad, paddingTop: space.xxl, gap: space.l },
  note: { textAlign: 'center' },
  frame: { overflow: 'hidden', borderWidth: hairline, borderRadius: radius.card },
  pill: {
    height: space.xxl + space.xs,
    paddingHorizontal: space.l,
    borderWidth: hairline,
    borderRadius: radius.pill,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
