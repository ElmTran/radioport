/**
 * 隐藏的组件样张（ROADMAP M5 的 playground）。
 * 现在只有静态组件；手势和动效原语等真机可以调手感时再加。
 */
import { router } from 'expo-router';
import { ScrollView, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { Hairline, Icon, Kicker, Pressable, Text, type IconName } from '@/ui/components';
import { useTheme } from '@/ui/theme';
import { layout, radius, space, type Palette } from '@/ui/tokens';

const ICONS: IconName[] = [
  'play',
  'pause',
  'prev',
  'next',
  'search',
  'queue',
  'repeat',
  'repeat1',
  'shuffle',
  'sequence',
  'heart',
  'more',
  'plus',
  'x',
  'refresh',
  'alert',
];

const SWATCHES: (keyof Palette)[] = [
  'bg',
  'surface',
  'inkStrong',
  'ink',
  'inkBody',
  'inkMuted',
  'inkFaint',
  'hair',
  'hairStrong',
  'accent',
  'accentSoft',
];

export default function Playground() {
  const insets = useSafeAreaInsets();
  const { colors, scheme, setPreference } = useTheme();

  return (
    <ScrollView
      contentContainerStyle={{
        paddingTop: insets.top + space.l,
        paddingBottom: insets.bottom + space.xxxl,
        paddingHorizontal: layout.pagePad,
      }}
    >
      <View style={styles.head}>
        <Pressable onPress={() => router.back()} style={styles.back} accessibilityLabel="返回">
          <Icon name="left" />
        </Pressable>
        <Pressable onPress={() => setPreference(scheme === 'dark' ? 'light' : 'dark')}>
          <Text variant="ui" ink="inkMuted">
            {scheme === 'dark' ? '深色' : '浅色'}
          </Text>
        </Pressable>
      </View>

      <Kicker>组件样张</Kicker>
      <Text variant="detailTitle" ink="inkStrong" style={styles.title}>
        片 · 跟手
      </Text>

      <Section title="颜色">
        <View style={styles.swatches}>
          {SWATCHES.map((k) => {
            const value = colors[k];
            return (
              <View key={k} style={styles.swatch}>
                <View
                  style={[styles.chip, { backgroundColor: typeof value === 'string' ? value : undefined, borderColor: colors.hairStrong }]}
                />
                <Text variant="number" ink="inkFaint">
                  {k}
                </Text>
              </View>
            );
          })}
        </View>
      </Section>

      <Section title="文字层级">
        <Text variant="hero" ink="inkStrong">
          我喜欢
        </Text>
        <Text variant="tab" ink="inkFaint">
          我的　发现　搜索
        </Text>
        <Text variant="song">Tears in Rain</Text>
        <Text variant="uiSmall" ink="inkMuted">
          Vangelis · Blade Runner
        </Text>
        <Text variant="duration" ink="inkFaint">
          03:01
        </Text>
      </Section>

      <Section title="歌曲行">
        <SongRow no="01" name="Mesa" sub="Hans Zimmer / Benjamin Wallfisch" dur="04:36" current />
        <SongRow no="02" name="富士山下" sub="陈奕迅 · What's Going On…?" dur="04:19" />
        <SongRow no="03" name="杀死那个石家庄人" sub="万能青年旅店" dur="04:27" last />
      </Section>

      <Section title="图标">
        <View style={styles.icons}>
          {ICONS.map((n) => (
            <View key={n} style={styles.iconCell}>
              <Icon name={n} ink="inkStrong" />
            </View>
          ))}
        </View>
      </Section>

      <Section title="胶囊按钮">
        <View style={styles.pills}>
          <Pressable style={[styles.pill, { borderColor: colors.hairStrong }]}>
            <Icon name="play" size={15} />
            <Text variant="ui" ink="inkStrong">
              播放全部
            </Text>
          </Pressable>
          <Pressable style={[styles.pill, { borderColor: colors.hairStrong }]}>
            <Text variant="ui" ink="inkMuted">
              收藏
            </Text>
          </Pressable>
        </View>
      </Section>
    </ScrollView>
  );
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <View style={styles.section}>
      <Kicker style={styles.sectionTitle}>{title}</Kicker>
      <Hairline strong />
      <View style={styles.sectionBody}>{children}</View>
    </View>
  );
}

function SongRow(props: { no: string; name: string; sub: string; dur: string; current?: boolean; last?: boolean }) {
  const { colors } = useTheme();
  return (
    <Pressable>
      <View style={styles.row}>
        <View style={[styles.rowCover, { backgroundColor: colors.surface }]} />
        <View style={styles.rowText}>
          <Text variant="song" ink={props.current ? 'inkStrong' : 'ink'} numberOfLines={1}>
            {props.name}
          </Text>
          <Text variant="uiSmall" ink="inkMuted" numberOfLines={1}>
            {props.sub}
          </Text>
        </View>
        {props.current ? (
          <View style={[styles.dot, { backgroundColor: colors.accent }]} />
        ) : (
          <Text variant="duration" ink="inkFaint">
            {props.dur}
          </Text>
        )}
      </View>
      {props.last ? null : <Hairline style={styles.rowLine} />}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  head: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: space.xl },
  back: { paddingVertical: space.s, paddingRight: space.l },
  title: { marginTop: space.s },
  section: { marginTop: space.xxxl },
  sectionTitle: { marginBottom: space.s },
  sectionBody: { paddingTop: space.l, gap: space.s },
  swatches: { flexDirection: 'row', flexWrap: 'wrap', gap: space.l },
  swatch: { width: 72, gap: space.xs },
  chip: { height: 40, borderWidth: 1, borderRadius: radius.thumb },
  row: { flexDirection: 'row', alignItems: 'center', height: layout.rowHeight, gap: layout.rowGap },
  rowCover: { width: layout.rowCover, height: layout.rowCover, borderRadius: radius.thumb },
  rowText: { flex: 1, minWidth: 0, gap: 3 },
  rowLine: { marginLeft: layout.rowCover + layout.rowGap },
  dot: { width: 6, height: 6, borderRadius: radius.pill },
  icons: { flexDirection: 'row', flexWrap: 'wrap' },
  iconCell: { width: 48, height: 48, alignItems: 'center', justifyContent: 'center' },
  pills: { flexDirection: 'row', gap: space.s },
  pill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.s,
    height: 38,
    paddingHorizontal: space.l,
    borderWidth: 1,
    borderRadius: radius.pill,
  },
});
