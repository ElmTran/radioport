/** 平台切换（发现页、搜索页共用）和平台名 */
import { StyleSheet, View } from 'react-native';

import type { OnlineSource } from '@/core/types/music';
import { Pressable, Text } from '@/ui/components';
import { useTheme } from '@/ui/theme';
import { space } from '@/ui/tokens';

/** 和 ONLINE_SOURCES 同序，网易云排第一 */
export const PLATFORMS = [
  ['wy', '网易云'],
  ['kw', '酷我'],
  ['kg', '酷狗'],
  ['tx', 'QQ音乐'],
  ['mg', '咪咕'],
] as const satisfies readonly (readonly [OnlineSource, string])[];

export const platformName = (s: string): string => PLATFORMS.find(([k]) => k === s)?.[1] ?? s;

export function PlatformTabs({ value, onChange }: { value: OnlineSource; onChange: (v: OnlineSource) => void }) {
  const { colors } = useTheme();
  return (
    <View style={styles.plat}>
      {PLATFORMS.map(([k, name]) => (
        <Pressable key={k} onPress={() => onChange(k)} style={styles.platBtn} accessibilityState={{ selected: k === value }}>
          <Text variant="ui" ink={k === value ? 'inkStrong' : 'inkFaint'}>
            {name}
          </Text>
          {k === value ? <View style={[styles.platInd, { backgroundColor: colors.accent }]} /> : null}
        </Pressable>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  plat: { flexDirection: 'row', gap: 18, marginTop: space.s, marginBottom: 22 },
  platBtn: { paddingVertical: space.s, alignItems: 'center' },
  platInd: { position: 'absolute', bottom: 0, width: 12, height: 1.5, borderRadius: 1 },
});
