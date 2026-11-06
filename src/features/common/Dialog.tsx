/**
 * 对话框的框架和控件（音源页、歌单管理共用）：从顶部落下，停在提示条下面，
 * 输入时不会被键盘挡住，操作失败的提示条也不会盖住它。
 */
import { useEffect, type ReactNode } from 'react';
import { BackHandler, Keyboard, Pressable as RNPressable, StyleSheet, TextInput, View, type TextInputProps } from 'react-native';
import Animated, { useAnimatedStyle, useSharedValue } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { scheduleOnRN } from 'react-native-worklets';

import { Aperture, Kicker, Pressable, Text } from '@/ui/components';
import { springTo } from '@/ui/motion/spring';
import { useTheme } from '@/ui/theme';
import { hairline, layout, radius, space, type } from '@/ui/tokens';

export function DialogFrame({ children, closing, onRequestClose, onClosed }: { children: ReactNode; closing: boolean; onRequestClose: () => void; onClosed: () => void }) {
  const insets = useSafeAreaInsets();
  const { colors, reducedMotion } = useTheme();
  const v = useSharedValue(0);

  useEffect(() => {
    springTo(v, closing ? 0 : 1, 0, reducedMotion, undefined, (done) => {
      'worklet';
      if (done && closing) scheduleOnRN(onClosed);
    });
  }, [closing, v, reducedMotion, onClosed]);

  // 输入框卸载时 Android 不会自己收键盘，留着会挡住下面的 mini 条和列表
  useEffect(() => {
    if (closing) Keyboard.dismiss();
  }, [closing]);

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

export function DialogHead({ kicker, title }: { kicker: string; title: string }) {
  return (
    <>
      <Kicker>{kicker}</Kicker>
      <Text variant="sheetTitle" ink="inkStrong" style={styles.title}>
        {title}
      </Text>
    </>
  );
}

export function DialogText({ children }: { children: ReactNode }) {
  return (
    <Text variant="ui" ink="inkMuted" style={styles.para}>
      {children}
    </Text>
  );
}

export function DialogActions({ children }: { children: ReactNode }) {
  return <View style={styles.actions}>{children}</View>;
}

/** 对话框按钮：primary 带发丝线描边的胶囊，其余是纯文字 */
export function DialogButton({ label, onPress, primary, busy, disabled }: { label: string; onPress: () => void; primary?: boolean; busy?: boolean; disabled?: boolean }) {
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

export function DialogInput(props: TextInputProps) {
  const { colors } = useTheme();
  return (
    <TextInput
      autoFocus
      autoCorrect={false}
      returnKeyType="done"
      placeholderTextColor={colors.inkFaint}
      selectionColor={colors.accent}
      {...props}
      style={[styles.input, { color: colors.inkStrong, borderBottomColor: colors.hairStrong }]}
    />
  );
}

export const dialogStyles = StyleSheet.create({
  para: { lineHeight: type.body.lineHeight },
  title: { marginTop: space.s, marginBottom: space.s },
});

const styles = StyleSheet.create({
  card: {
    position: 'absolute',
    left: layout.mini.inset,
    right: layout.mini.inset,
    paddingHorizontal: layout.pagePad - layout.mini.inset,
    paddingTop: space.xl,
    paddingBottom: space.m,
    borderWidth: hairline,
  },
  title: dialogStyles.title,
  para: dialogStyles.para,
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
