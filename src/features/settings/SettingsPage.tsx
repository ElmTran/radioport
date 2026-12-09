/**
 * 设置：音源管理入口、首选音质、自动换源、音频缓存、显示、电池优化引导、关于。
 * 版式和音源页一致：推入页、左上角返回、kicker 分节、发丝线分隔。
 *
 * 没有"中文字体（文楷 / 宋体）"：宋体还没内嵌，见 store/settings.ts 顶部。
 */
import { Children, Fragment, useEffect, useState, type ReactNode } from 'react';
import { Linking, ScrollView, StyleSheet, View } from 'react-native';
import { useReducedMotion } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { getPlatform } from '@/core/platform';
import { QUALITY_ORDER, isOnline, type OnlineSource, type Quality } from '@/core/types/music';
import { importLxFile } from '@/features/library/actions';
import { PLATFORMS, platformName } from '@/features/common/PlatformTabs';
import { ensurePlatform } from '@/platform';
import { engine } from '@/player/engine';
import { useCloud } from '@/store/cloud';
import { QUALITY_LABEL, useCurrentSong, usePlayer } from '@/store/player';
import { CACHE_LIMITS, formatBytes, qualityOf, useSettings, type ThemePreference } from '@/store/settings';
import { Icon, Kicker, Pressable, Text } from '@/ui/components';
import { useTheme } from '@/ui/theme';
import { hairline, icon, layout, radius, space } from '@/ui/tokens';

import { useShell } from '../shell/state';
import { Choices, Toggle, type Choice } from './controls';

/**
 * 这个平台能选的音质。全部列出来，按高到低排。
 *
 * 不按音源上报的 qualitys 过滤：`user-api-preload.js`（LX 兼容基准，不能改）只放行
 * 128k / 320k / flac / flac24bit 这四种，音源脚本里更丰富的音质（Hi-Res、杜比全景声、母带、192k）
 * 在状态里根本传不过来。脚本自己会把取不到的音质映射到能给的档位，所以这里可以放心全列。
 */
function qualityChoices(): Choice<Quality>[] {
  return QUALITY_ORDER.map((q) => ({ value: q, label: QUALITY_LABEL[q] ?? q }));
}
const LIMIT_OPTIONS: Choice<number>[] = CACHE_LIMITS.map((b) => ({ value: b, label: formatBytes(b) }));
const THEME_OPTIONS: Choice<ThemePreference>[] = [
  { value: 'system', label: '跟随系统' },
  { value: 'dark', label: '深色' },
  { value: 'light', label: '浅色' },
];

const message = (e: unknown) => (e instanceof Error ? e.message : String(e));

export function SettingsPage({ bottomInset }: { bottomInset: number }) {
  const insets = useSafeAreaInsets();
  const { colors } = useTheme();
  const pop = useShell((s) => s.pop);
  const push = useShell((s) => s.push);
  const openSheet = useShell((s) => s.openSheet);
  const showToast = usePlayer((s) => s.showToast);
  const settings = useSettings();
  const cloudConfig = useCloud((s) => s.config);
  const cloudStats = useCloud((s) => s.stats);
  const currentSong = useCurrentSong();
  // 音质设置先选平台：默认跟着正在播放的歌走，没在播就是网易云
  const [qualityPlatform, setQualityPlatform] = useState<OnlineSource>(() => (currentSong && isOnline(currentSong) ? currentSong.source : 'wy'));
  const systemReduced = useReducedMotion();
  const version = appVersion();

  const [cacheSize, setCacheSize] = useState<number | null>(null);
  const [clearing, setClearing] = useState(false);
  useEffect(() => {
    let alive = true;
    engine.getCacheSize().then(
      (n) => alive && setCacheSize(n),
      () => alive && setCacheSize(null),
    );
    return () => {
      alive = false;
    };
  }, []);

  const clearCache = () => {
    if (clearing) return;
    setClearing(true);
    engine
      .clearCache()
      .then(
        () => {
          setCacheSize(0);
          showToast('已清理音频缓存');
        },
        (e) => showToast('清理失败', message(e)),
      )
      .finally(() => setClearing(false));
  };

  const openBatterySettings = () => {
    Linking.sendIntent('android.settings.IGNORE_BATTERY_OPTIMIZATION_SETTINGS')
      .catch(() => Linking.openSettings())
      .catch(() => showToast('打不开系统设置', '可以在系统设置的"电池"里找到 Radioport'));
  };

  return (
    <View style={styles.fill}>
      <ScrollView contentContainerStyle={{ paddingBottom: bottomInset }}>
        <View style={[styles.head, { paddingTop: insets.top + layout.headerHeight + space.l }]}>
          <Kicker>播放 · 缓存 · 显示</Kicker>
          <Text variant="detailTitle" ink="inkStrong" style={styles.title}>
            设置
          </Text>
          <Text variant="ui" ink="inkMuted" style={styles.lede}>
            改动立即生效，只存在这台手机上。
          </Text>
        </View>

        <Section title="音源">
          <Row label="音源管理" hint="导入、切换音源，查看支持的平台和音质" onPress={() => push({ kind: 'sources' })}>
            <Icon name="right" size={icon.small} ink="inkFaint" />
          </Row>
        </Section>

        <Section title="数据">
          <Row
            label="导入 LX 数据"
            hint="选 LX 导出的 .lxmc 或 .json 文件。「我的收藏」并入我喜欢，试听列表变成普通歌单"
            onPress={() => void importLxFile()}
          >
            <Icon name="right" size={icon.small} ink="inkFaint" />
          </Row>
        </Section>

        <Section title="播放">
          <Row
            label="首选平台"
            hint="每个平台单独保存首选音质"
            onPress={() =>
              openSheet({
                kind: 'choose',
                title: '首选平台',
                options: PLATFORMS.map(([key, name]) => ({ value: key, label: name })),
                value: qualityPlatform,
                onPick: (v) => setQualityPlatform(v as OnlineSource),
              })
            }
          >
            <Value text={platformName(qualityPlatform)} />
          </Row>
          <Row
            label="首选音质"
            hint="音源取不到这个音质时会自动落到更低的档位"
            onPress={() =>
              openSheet({
                kind: 'choose',
                title: '首选音质',
                options: qualityChoices().map((c) => ({ value: c.value, label: c.label })),
                value: qualityOf(settings.quality, qualityPlatform),
                onPick: (v) => settings.update({ quality: { ...settings.quality, [qualityPlatform]: v as Quality } }),
              })
            }
          >
            <Value text={QUALITY_LABEL[qualityOf(settings.quality, qualityPlatform)] ?? ''} />
          </Row>
          <Row
            label="自动换源"
            hint="当前平台取不到链接时，去其他平台找同一首歌"
            onPress={() => settings.update({ allowFallback: !settings.allowFallback })}
            switchOn={settings.allowFallback}
          >
            <Toggle on={settings.allowFallback} />
          </Row>
        </Section>

        <Section title="缓存">
          <Row label="音频缓存" hint={cacheSize === null ? '正在读取…' : `已用 ${formatBytes(cacheSize)}，边听边存，超出上限时先删最久没听的`}>
            <Pressable
              onPress={clearCache}
              style={[styles.pill, { borderColor: colors.hairStrong }]}
              accessibilityLabel="清理音频缓存"
              disabled={clearing}
            >
              <Text variant="ui" ink={clearing ? 'inkFaint' : 'inkStrong'}>
                {clearing ? '正在清理' : '清理'}
              </Text>
            </Pressable>
          </Row>
          <ChoiceRow label="缓存上限">
            <Choices options={LIMIT_OPTIONS} value={settings.cacheLimit} onChange={(cacheLimit) => settings.update({ cacheLimit })} mono />
          </ChoiceRow>
          <Row
            label="云端转存（Cloudflare R2）"
            hint={
              cloudConfig.enabled
                ? `已开启 · 云端已存 ${cloudStats.objectCount} 首（${formatBytes(cloudStats.totalBytes)}）`
                : '把播过的歌自动存到个人 R2 私有桶（能取到的音质都存），提升播放稳定性'
            }
            onPress={() => push({ kind: 'cloud' })}
          >
            <Icon name="right" size={icon.small} ink="inkFaint" />
          </Row>
        </Section>

        <Section title="显示">
          <ChoiceRow label="主题">
            <Choices options={THEME_OPTIONS} value={settings.theme} onChange={(theme) => settings.update({ theme })} />
          </ChoiceRow>
          <Row
            label="减少动效"
            hint={
              systemReduced
                ? '系统已经打开"移除动画"，App 会跟着减少动效'
                : '手势仍然跟手，松手直接到位；关掉入场、Ken Burns 和视差'
            }
            onPress={() => settings.update({ reduceMotion: !settings.reduceMotion })}
            switchOn={settings.reduceMotion}
          >
            <Toggle on={settings.reduceMotion} />
          </Row>
          <Row
            label="歌词翻译"
            hint="歌曲有翻译时，显示在每行歌词下面"
            onPress={() => settings.update({ lyricTranslation: !settings.lyricTranslation })}
            switchOn={settings.lyricTranslation}
          >
            <Toggle on={settings.lyricTranslation} />
          </Row>
          <Row
            label="歌词罗马音"
            hint="歌曲有罗马音时显示。和翻译都有时，优先显示翻译"
            onPress={() => settings.update({ lyricRoman: !settings.lyricRoman })}
            switchOn={settings.lyricRoman}
          >
            <Toggle on={settings.lyricRoman} />
          </Row>
        </Section>

        <Section title="后台播放">
          <ChoiceRow
            label="电池优化"
            hint={'有些系统为了省电，会在后台把播放器停掉，听着听着就没声音了。在系统设置里把 Radioport 设为"不优化"或"无限制"，后台播放会更稳。'}
          >
            <Pressable onPress={openBatterySettings} style={[styles.pill, styles.pillBelow, { borderColor: colors.hairStrong }]}>
              <Text variant="ui" ink="inkStrong">
                打开电池优化设置
              </Text>
            </Pressable>
          </ChoiceRow>
        </Section>

        <Section title="关于">
          <Row label="版本">
            <Text variant="meta" ink="inkFaint">
              v{version}
            </Text>
          </Row>
          <ChoiceRow
            label="致谢"
            hint="曲库接口和自定义音源的兼容，参考了 LX Music（lx-music-mobile，Apache-2.0）的实现。感谢 LX Music 的作者和贡献者。"
          />
        </Section>
      </ScrollView>

      {/* 内容滚上去时不能和状态栏、返回键叠在一起 */}
      <View pointerEvents="none" style={[styles.topFill, { height: insets.top + layout.headerHeight, backgroundColor: colors.bg }]} />
      <View style={[styles.bar, { top: insets.top }]}>
        <Pressable onPress={pop} style={styles.back} accessibilityRole="button" accessibilityLabel="返回">
          <Icon name="left" />
        </Pressable>
      </View>
    </View>
  );
}

function appVersion(): string {
  ensurePlatform();
  return getPlatform().appVersion;
}

/** 一组设置：kicker 分节，行与行之间用发丝线隔开，没有卡片底色 */
function Section({ title, children }: { title: string; children: ReactNode }) {
  const { colors } = useTheme();
  const items = Children.toArray(children);
  return (
    <View style={styles.section}>
      <Kicker style={styles.sectionTitle}>{title}</Kicker>
      <View>
        {items.map((c, i) => (
          <Fragment key={i}>
            {i > 0 ? <View style={[styles.sep, { backgroundColor: colors.hair }]} /> : null}
            {c}
          </Fragment>
        ))}
      </View>
    </View>
  );
}

/** 右侧的当前值 + 指示箭头，点整行打开选择面板 */
function Value({ text }: { text: string }) {
  return (
    <View style={styles.value}>
      <Text variant="body" ink="inkMuted">
        {text}
      </Text>
      <Icon name="right" size={icon.small} ink="inkFaint" />
    </View>
  );
}

function Label({ label, hint }: { label: string; hint?: string }) {
  return (
    <View style={styles.flex}>
      <Text variant="body" ink="ink">
        {label}
      </Text>
      {hint ? (
        <Text variant="uiSmall" ink="inkFaint" style={styles.hint}>
          {hint}
        </Text>
      ) : null}
    </View>
  );
}

/** 一行：左边名称和说明，右边控件。有 onPress 时整行可点；switchOn 有值时这一行是开关 */
function Row({
  label,
  hint,
  children,
  onPress,
  switchOn,
}: {
  label: string;
  hint?: string;
  children?: ReactNode;
  onPress?: () => void;
  switchOn?: boolean;
}) {
  const body = (
    <View style={styles.row}>
      <Label label={label} hint={hint} />
      {children}
    </View>
  );
  return onPress ? (
    <Pressable
      onPress={onPress}
      accessibilityRole={switchOn === undefined ? 'button' : 'switch'}
      accessibilityState={switchOn === undefined ? undefined : { checked: switchOn }}
      accessibilityLabel={label}
    >
      {body}
    </Pressable>
  ) : (
    body
  );
}

/** 名称和说明在上，控件（单选、按钮）在下 */
function ChoiceRow({ label, hint, children }: { label: string; hint?: string; children?: ReactNode }) {
  return (
    <View style={styles.block}>
      <Label label={label} hint={hint} />
      {children}
    </View>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  flex: { flex: 1, minWidth: 0 },
  head: { paddingHorizontal: layout.pagePad, paddingBottom: space.s },
  title: { marginTop: space.s },
  lede: { marginTop: space.s },
  section: { marginTop: space.xxl, marginHorizontal: layout.pagePad },
  sectionTitle: { marginBottom: space.s },
  sep: { height: hairline },
  value: { flexDirection: 'row', alignItems: 'center', gap: space.s },
  row: { minHeight: layout.rowHeight, flexDirection: 'row', alignItems: 'center', gap: space.l, paddingVertical: space.m },
  hint: { marginTop: space.xs },
  block: { paddingVertical: space.l },
  pill: {
    height: space.xxl + space.xs,
    paddingHorizontal: space.l,
    borderWidth: hairline,
    borderRadius: radius.pill,
    alignItems: 'center',
    justifyContent: 'center',
  },
  pillBelow: { alignSelf: 'flex-start', marginTop: space.m },
  topFill: { position: 'absolute', left: 0, right: 0, top: 0 },
  bar: { position: 'absolute', left: space.s, height: layout.headerHeight, justifyContent: 'center' },
  back: { width: space.xxxl + space.xs, height: space.xxxl + space.xs, alignItems: 'center', justifyContent: 'center' },
});
