/**
 * 音源的全局部分，挂在 AppShell 里（面板之上、提示条之下）：
 * - 首屏入场结束后启动当前音源（TECH.md §5 第 7 条：首屏不跑音源脚本）
 * - 音源页的对话框：从链接导入、删除确认
 * - 当前音源的更新提示（PRD F1）
 *
 * 对话框从顶部落下，停在提示条下面：输入链接时不会被键盘挡住，导入失败的提示条也不会盖住它。
 */
import { useEffect, useState, type ReactNode } from 'react';
import { BackHandler, Linking, Pressable as RNPressable, ScrollView, StyleSheet, TextInput, useWindowDimensions, View } from 'react-native';
import Animated, { useAnimatedStyle, useSharedValue } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { scheduleOnRN } from 'react-native-worklets';

import { usePlayer } from '@/store/player';
import { dismissSourceAlert, errorText, removeSource, setSourceUpdateAlert, startSources, useSources } from '@/store/sources';
import { Aperture, Kicker, Pressable, Text } from '@/ui/components';
import { springTo } from '@/ui/motion/spring';
import { useTheme } from '@/ui/theme';
import { duration, hairline, layout, radius, space, type } from '@/ui/tokens';

import { importFromUrl, sourceName, useSourceDialog, type SourceDialog } from './actions';

/** 首屏入场编排（duration.intro）和一次切页之后再启动音源 */
const START_DELAY = duration.intro + duration.open;
/** 更新日志最多占屏幕高度的这么多，超出滚动 */
const LOG_MAX_HEIGHT = 0.4;

export function SourcesLayer() {
  const dialog = useSourceDialog((s) => s.dialog);
  const closing = useSourceDialog((s) => s.closing);
  const close = useSourceDialog((s) => s.close);
  const clear = useSourceDialog((s) => s.clear);
  const alert = useSources((s) => s.alert);

  useEffect(() => {
    const id = setTimeout(() => void startSources(), START_DELAY);
    return () => clearTimeout(id);
  }, []);

  // 更新提示排在用户自己打开的对话框后面
  useEffect(() => {
    if (!alert || dialog) return;
    dismissSourceAlert();
    useSourceDialog.getState().open({ kind: 'alert', alert });
  }, [alert, dialog]);

  if (!dialog) return null;
  return (
    <DialogFrame key={dialogKey(dialog)} closing={closing} onRequestClose={close} onClosed={clear}>
      {dialog.kind === 'url' ? <UrlImport /> : dialog.kind === 'remove' ? <RemoveConfirm id={dialog.id} /> : <UpdateAlert dialog={dialog} />}
    </DialogFrame>
  );
}

function dialogKey(d: SourceDialog): string {
  return d.kind === 'remove' ? `remove-${d.id}` : d.kind === 'alert' ? `alert-${d.alert.sourceId}` : d.kind;
}

// ---------------------------------------------------------------- 框架

function DialogFrame({ children, closing, onRequestClose, onClosed }: { children: ReactNode; closing: boolean; onRequestClose: () => void; onClosed: () => void }) {
  const insets = useSafeAreaInsets();
  const { colors, reducedMotion } = useTheme();
  const v = useSharedValue(0);

  useEffect(() => {
    springTo(v, closing ? 0 : 1, 0, reducedMotion, undefined, (done) => {
      'worklet';
      if (done && closing) scheduleOnRN(onClosed);
    });
  }, [closing, v, reducedMotion, onClosed]);

  // 返回键先关对话框（后注册的先收到）
  useEffect(() => {
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      onRequestClose();
      return true;
    });
    return () => sub.remove();
  }, [onRequestClose]);

  const scrim = useAnimatedStyle(() => ({ opacity: v.value }));
  const card = useAnimatedStyle(() => ({ opacity: v.value, transform: [{ translateY: (1 - v.value) * -space.xxl }] }));

  return (
    <View style={StyleSheet.absoluteFill} pointerEvents={closing ? 'none' : 'auto'}>
      <Animated.View style={[StyleSheet.absoluteFill, { backgroundColor: colors.scrim }, scrim]}>
        {/* 遮罩不需要按压反馈，直接用 RN 的 Pressable：它自己要铺满才点得到 */}
        <RNPressable style={StyleSheet.absoluteFill} onPress={onRequestClose} accessibilityLabel="关闭" />
      </Animated.View>
      <Animated.View
        style={[styles.card, { top: insets.top + layout.headerHeight, backgroundColor: colors.surface, borderColor: colors.hairStrong }, card]}
      >
        {children}
      </Animated.View>
    </View>
  );
}

function Actions({ children }: { children: ReactNode }) {
  return <View style={styles.actions}>{children}</View>;
}

/** 对话框按钮：primary 带发丝线描边的胶囊，其余是纯文字 */
function Button({ label, onPress, primary, busy, disabled }: { label: string; onPress: () => void; primary?: boolean; busy?: boolean; disabled?: boolean }) {
  const { colors } = useTheme();
  return (
    <Pressable
      onPress={onPress}
      disabled={disabled || busy}
      accessibilityRole="button"
      style={[styles.button, primary && { borderColor: colors.hairStrong, borderWidth: hairline }]}
    >
      {busy ? <Aperture size={space.l} /> : null}
      <Text variant="ui" ink={disabled ? 'inkFaint' : primary ? 'inkStrong' : 'inkMuted'}>
        {label}
      </Text>
    </Pressable>
  );
}

// ---------------------------------------------------------------- 从链接导入

function UrlImport() {
  const { colors } = useTheme();
  const close = useSourceDialog((s) => s.close);
  const [url, setUrl] = useState('');
  const [busy, setBusy] = useState(false);
  const valid = /^https?:\/\/\S+$/i.test(url.trim());

  const submit = async () => {
    if (!valid || busy) return;
    setBusy(true);
    const ok = await importFromUrl(url);
    setBusy(false);
    if (ok) close();
  };

  return (
    <>
      <Kicker>导入音源</Kicker>
      <Text variant="sheetTitle" ink="inkStrong" style={styles.title}>
        从链接导入
      </Text>
      <Text variant="uiSmall" ink="inkMuted">
        粘贴脚本的下载地址，http 或 https 开头，指向 .js 文件本身。
      </Text>
      <TextInput
        value={url}
        onChangeText={setUrl}
        onSubmitEditing={submit}
        editable={!busy}
        autoFocus
        autoCapitalize="none"
        autoCorrect={false}
        keyboardType="url"
        returnKeyType="done"
        placeholder="https://…/latest.js"
        placeholderTextColor={colors.inkFaint}
        selectionColor={colors.accent}
        style={[styles.input, { color: colors.inkStrong, borderBottomColor: colors.hairStrong }]}
      />
      <Actions>
        <Button label="取消" onPress={close} />
        <Button label={busy ? '正在下载' : '导入'} primary busy={busy} disabled={!valid} onPress={submit} />
      </Actions>
    </>
  );
}

// ---------------------------------------------------------------- 删除确认

/** 文案在打开时定下来：删掉以后列表变了，关闭动画里的字不能跟着变 */
function removeText(id: string) {
  const { list, activeId } = useSources.getState();
  const next = list.find((e) => e.id !== id);
  const consequence = id !== activeId ? '' : next ? `它是当前音源，删掉后换到「${next.info.name}」。` : '这是最后一个音源，删掉后取不到播放链接。';
  return { name: sourceName(id), consequence, wasActive: id === activeId };
}

function RemoveConfirm({ id }: { id: string }) {
  const close = useSourceDialog((s) => s.close);
  const [{ name, consequence, wasActive }] = useState(() => removeText(id));

  const confirm = () => {
    removeSource(id);
    close();
    const nextActive = useSources.getState().activeId;
    usePlayer.getState().showToast(`已删除「${name}」`, wasActive && nextActive ? `已切换到「${sourceName(nextActive)}」` : undefined);
  };

  return (
    <>
      <Kicker>删除音源</Kicker>
      <Text variant="sheetTitle" ink="inkStrong" style={styles.title}>
        删除「{name}」？
      </Text>
      <Text variant="ui" ink="inkMuted" style={styles.para}>
        脚本会从这台手机上删掉，以后要用得重新导入。{consequence}
      </Text>
      <Actions>
        <Button label="取消" onPress={close} />
        <Button label="删除" primary onPress={confirm} />
      </Actions>
    </>
  );
}

// ---------------------------------------------------------------- 更新提示

function UpdateAlert({ dialog }: { dialog: Extract<SourceDialog, { kind: 'alert' }> }) {
  const { height } = useWindowDimensions();
  const close = useSourceDialog((s) => s.close);
  const { alert } = dialog;
  // preload 对 updateUrl 的校验很松，只打开网页链接
  const url = alert.updateUrl && /^https?:\/\//i.test(alert.updateUrl) ? alert.updateUrl : null;

  const open = () => {
    close();
    Linking.openURL(url!).catch((e) => usePlayer.getState().showToast('打不开更新地址', errorText(e)));
  };
  const mute = () => {
    setSourceUpdateAlert(alert.sourceId, false);
    close();
    usePlayer.getState().showToast(`不再提醒「${alert.name}」的更新`, '可以在音源页重新打开');
  };

  return (
    <>
      <Kicker>音源更新</Kicker>
      <Text variant="sheetTitle" ink="inkStrong" style={styles.title}>
        「{alert.name}」有新版本
      </Text>
      <ScrollView style={{ maxHeight: height * LOG_MAX_HEIGHT }} contentContainerStyle={styles.log}>
        <Text variant="ui" ink="inkBody" selectable style={styles.para}>
          {alert.log}
        </Text>
      </ScrollView>
      {url ? (
        <Text variant="uiSmall" ink="inkFaint" numberOfLines={1} style={styles.url}>
          {url}
        </Text>
      ) : null}
      <Actions>
        <Button label="不再提醒" onPress={mute} />
        <View style={styles.flex} />
        <Button label="关闭" onPress={close} />
        {url ? <Button label="打开更新地址" primary onPress={open} /> : null}
      </Actions>
    </>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  card: {
    position: 'absolute',
    left: layout.mini.inset,
    right: layout.mini.inset,
    paddingHorizontal: layout.pagePad - layout.mini.inset,
    paddingTop: space.xl,
    paddingBottom: space.m,
    borderWidth: hairline,
  },
  title: { marginTop: space.s, marginBottom: space.s },
  para: { lineHeight: type.body.lineHeight },
  log: { paddingVertical: space.xs },
  url: { marginTop: space.s },
  input: { ...type.body, marginTop: space.m, paddingHorizontal: 0, paddingVertical: space.m, borderBottomWidth: hairline },
  actions: { flexDirection: 'row', alignItems: 'center', justifyContent: 'flex-end', gap: space.xs, marginTop: space.l },
  button: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.s,
    height: space.xxxl,
    paddingHorizontal: space.l,
    borderRadius: radius.pill,
  },
});
