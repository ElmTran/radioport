/**
 * 根布局：手势根、主题、全局噪点层。
 * 播放页是全局浮层（TECH.md §2），以后挂在这里，不做成路由页面。
 */
import { Stack } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { StyleSheet, View } from 'react-native';
import { GestureHandlerRootView } from 'react-native-gesture-handler';

import { Grain } from '@/ui/components';
import { ThemeProvider, useTheme } from '@/ui/theme';

function Shell() {
  const { colors, scheme } = useTheme();
  return (
    <View style={[styles.fill, { backgroundColor: colors.bg }]}>
      <Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: colors.bg } }} />
      <Grain />
      <StatusBar style={scheme === 'dark' ? 'light' : 'dark'} />
    </View>
  );
}

export default function RootLayout() {
  return (
    <GestureHandlerRootView style={styles.fill}>
      <ThemeProvider>
        <Shell />
      </ThemeProvider>
    </GestureHandlerRootView>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
});
