/**
 * 字体样张：验收"文楷字体渲染正常"（ROADMAP M0）。入口在音源页底部，也可以用 radioport://fonts 打开。
 */
import { Link } from 'expo-router';
import { ScrollView, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { Hairline, Kicker, Pressable, Text } from '@/ui/components';
import { useTheme } from '@/ui/theme';
import { layout, space } from '@/ui/tokens';

export default function Fonts() {
  const insets = useSafeAreaInsets();
  const { scheme, setPreference } = useTheme();

  return (
    <ScrollView
      contentContainerStyle={{
        paddingTop: insets.top + space.xxxl,
        paddingBottom: insets.bottom + space.xxxl,
        paddingHorizontal: layout.pagePad,
      }}
    >
      <Kicker>Radioport · M0</Kicker>
      <Text variant="display" ink="inkStrong" style={styles.title}>
        Radioport
      </Text>
      <Text variant="body" ink="inkMuted">
        字体样张。确认下面每一行都是对应的字体，而不是系统默认字体。
      </Text>

      <View style={styles.section}>
        <Hairline strong />
        <Specimen label="文楷 · 播放页歌名 32">
          <Text variant="playerTitle" ink="inkStrong">
            雨落在霓虹的背面
          </Text>
        </Specimen>
        <Specimen label="文楷 · 歌词 25">
          <Text variant="lyric" ink="inkStrong">
            我把频率调回那一天
          </Text>
        </Specimen>
        <Specimen label="文楷 · 歌名 17">
          <Text variant="song">富士山下 · 杀死那个石家庄人</Text>
        </Specimen>
        <Specimen label="Source Serif 4 · 斜体">
          <Text variant="album" ink="inkMuted">
            Blade Runner 2049
          </Text>
        </Specimen>
        <Specimen label="JetBrains Mono · 读数">
          <Text variant="meta" ink="inkFaint">
            FLAC 24BIT · 03:01 / 04:36 · No. 01
          </Text>
        </Specimen>
        <Specimen label="系统界面字体">
          <Text variant="uiSmall" ink="inkMuted">
            Hans Zimmer / Benjamin Wallfisch
          </Text>
        </Specimen>
      </View>

      <View style={styles.actions}>
        <Pressable onPress={() => setPreference(scheme === 'dark' ? 'light' : 'dark')} style={styles.action}>
          <Text variant="ui" ink="inkStrong">
            切换为{scheme === 'dark' ? '浅色' : '深色'}
          </Text>
        </Pressable>
        <Link href="/playground" asChild>
          <Pressable style={styles.action}>
            <Text variant="ui" ink="inkStrong">
              组件样张
            </Text>
          </Pressable>
        </Link>
      </View>
    </ScrollView>
  );
}

function Specimen({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <View style={styles.specimen}>
      <Text variant="number" ink="inkFaint" style={styles.specimenLabel}>
        {label}
      </Text>
      {children}
      <Hairline style={styles.specimenLine} />
    </View>
  );
}

const styles = StyleSheet.create({
  title: { marginTop: space.s, marginBottom: space.s },
  section: { marginTop: space.xxl },
  specimen: { paddingTop: space.l },
  specimenLabel: { marginBottom: space.s },
  specimenLine: { marginTop: space.l },
  actions: { flexDirection: 'row', gap: space.m, marginTop: space.xxl },
  action: { paddingVertical: space.m, paddingRight: space.l },
});
