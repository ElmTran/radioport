/**
 * S8 音源管理：西文大标题、已导入列表、导入入口。
 *
 * - 点一行切换当前音源；当前音源初始化失败时可以重试
 * - 每行：名称、版本、作者、状态；可用时列出支持的平台和音质；主页、更新提醒开关、删除
 * - 对话框（从链接导入、删除确认、更新提示）在全局的 SourcesLayer 里
 */
import { Fragment, useEffect, useState } from 'react';
import { Linking, ScrollView, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import type { SourceEntry, SourceState } from '@/core/source/manager';
import { PLATFORMS } from '@/features/common/PlatformTabs';
import { QUALITY_LABEL, usePlayer } from '@/store/player';
import { errorText, retrySource, setActiveSource, setSourceUpdateAlert, startSources, useSources } from '@/store/sources';
import { Icon, type IconName, Kicker, Pressable, Spinner, Text } from '@/ui/components';
import { useTheme } from '@/ui/theme';
import { hairline, layout, radius, space } from '@/ui/tokens';

import { useShell } from '../shell/state';
import { importFromFile, useSourceDialog } from './actions';

export function SourcesPage({ bottomInset }: { bottomInset: number }) {
  const insets = useSafeAreaInsets();
  const { colors } = useTheme();
  const pop = useShell((s) => s.pop);
  const list = useSources((s) => s.list);
  const activeId = useSources((s) => s.activeId);
  const status = useSources((s) => s.status);
  const loaded = useSources((s) => s.loaded);
  const openDialog = useSourceDialog((s) => s.open);
  const [picking, setPicking] = useState(false);

  // 打开音源页也算"用到音源"：没启动的话现在启动
  useEffect(() => {
    void startSources();
  }, []);

  const pickFile = async () => {
    if (picking) return;
    setPicking(true);
    await importFromFile();
    setPicking(false);
  };

  return (
    <View style={styles.fill}>
      <ScrollView contentContainerStyle={{ paddingBottom: bottomInset }}>
        <View style={[styles.head, { paddingTop: insets.top + layout.headerHeight + space.l }]}>
          <Kicker>设置 · 音源</Kicker>
          <View style={styles.titleRow}>
            <Text variant="display" ink="inkStrong">
              Sources
            </Text>
            <Text variant="sheetTitle" ink="inkMuted">
              音源
            </Text>
          </View>
          <Text variant="ui" ink="inkMuted" style={styles.lede}>
            音源只负责把一首歌换成可播放的链接。同一时间只启用一个，点一下切换；搜索、歌词和封面不经过音源。
          </Text>
        </View>

        <View style={styles.list}>
          {loaded && !list.length ? (
            <Text variant="ui" ink="inkFaint" style={styles.empty}>
              还没有导入音源。没有音源时可以搜索、看歌词，但取不到播放链接。
            </Text>
          ) : null}
          {list.map((e, i) => (
            <Fragment key={e.id}>
              {i > 0 ? <View style={[styles.sep, { backgroundColor: colors.hair }]} /> : null}
              <SourceRow entry={e} state={status[e.id] ?? IDLE} active={e.id === activeId} onRemove={() => openDialog({ kind: 'remove', id: e.id })} />
            </Fragment>
          ))}
        </View>

        <View style={styles.imports}>
          <Kicker style={styles.importsTitle}>导入</Kicker>
          <View>
            <ImportRow icon="file" label="从本地文件导入" hint=".js" busy={picking} onPress={pickFile} />
            <View style={[styles.sep, { backgroundColor: colors.hair }]} />
            <ImportRow icon="link" label="从链接导入" hint="URL" onPress={() => openDialog({ kind: 'url' })} />
          </View>
        </View>
        <Text variant="uiSmall" ink="inkFaint" style={styles.foot}>
          兼容 LX Music 自定义源（API 2.0.0）。脚本开头需要带 @name、@version 等信息注释；导入后在独立的沙箱里初始化，切换音源时旧的会被停止，失败时会在这里写明原因。
        </Text>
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

const IDLE: SourceState = { state: 'idle' };

function stateLabel(state: SourceState, active: boolean): string {
  switch (state.state) {
    case 'initing':
      return '初始化中';
    case 'ready':
      return active ? '可用 · 当前' : '可用';
    case 'failed':
      return '失败';
    default:
      // 只有当前音源会运行；其他的显示"未启用"，当前的在懒启动之前显示"等待启动"
      return active ? '等待启动' : '未启用';
  }
}

function SourceRow({ entry, state, active, onRemove }: { entry: SourceEntry; state: SourceState; active: boolean; onRemove: () => void }) {
  const { colors } = useTheme();
  const { info } = entry;
  const busy = state.state === 'initing';

  const select = () => {
    if (active) return;
    setActiveSource(entry.id).then(
      (s) => s?.state === 'failed' && usePlayer.getState().showToast(`「${info.name}」初始化失败`, s.error),
      () => {},
    );
    usePlayer.getState().showToast(`已切换到「${info.name}」`, '正在初始化');
  };
  const retry = () => {
    retrySource().then(
      (s) => {
        // idle：重试途中切到了别的音源，不用提示
        if (s?.state === 'ready') usePlayer.getState().showToast(`「${info.name}」已可用`);
        else if (s?.state === 'failed') usePlayer.getState().showToast(`「${info.name}」还是失败了`, s.error);
      },
      () => {},
    );
  };
  const openHome = () => {
    Linking.openURL(info.homepage).catch((e) => usePlayer.getState().showToast('打不开主页', errorText(e)));
  };
  const home = /^https?:\/\//i.test(info.homepage) ? info.homepage : null;
  const meta = [info.author || '未知作者', stateLabel(state, active)].join(' · ');

  return (
    <View>
      <Pressable onPress={select} accessibilityRole="radio" accessibilityState={{ selected: active }} accessibilityLabel={`${info.name}，${stateLabel(state, active)}`}>
        <View style={styles.src}>
          <View style={[styles.radio, { borderColor: active ? colors.accent : colors.hairStrong }]}>
            {active ? <View style={[styles.radioDot, { backgroundColor: colors.accent }]} /> : null}
          </View>
          <View style={styles.flex}>
            <View style={styles.srcTop}>
              <Text variant="song" ink="inkStrong" numberOfLines={1} style={styles.shrink}>
                {info.name}
              </Text>
              {info.version ? (
                <Text variant="duration" ink="inkFaint" numberOfLines={1} style={styles.shrink}>
                  v{info.version}
                </Text>
              ) : null}
            </View>
            <View style={styles.srcMeta}>
              {busy ? <Spinner size={15} /> : null}
              <Text variant="uiSmall" ink="inkMuted" numberOfLines={1} style={styles.shrink}>
                {meta}
              </Text>
            </View>
            {info.description ? (
              <Text variant="uiSmall" ink="inkFaint" numberOfLines={2} style={styles.desc}>
                {info.description}
              </Text>
            ) : null}
            {state.state === 'ready' ? <Platforms sources={state.sources} /> : null}
          </View>
        </View>
      </Pressable>

      {state.state === 'failed' ? (
        <View style={styles.indent}>
          <View style={styles.err}>
            <Icon name="alert" size={15} ink="inkMuted" />
            <Text variant="uiSmall" ink="inkBody" selectable style={styles.flex}>
              {state.error || '初始化失败'}
            </Text>
          </View>
          <Pill icon="refresh" label="重试" onPress={retry} />
        </View>
      ) : null}

      <View style={[styles.indent, styles.tools]}>
        {home ? <Tool icon="link" label="主页" onPress={openHome} /> : null}
        <Tool
          icon={entry.allowUpdateAlert ? 'check' : 'x'}
          label={entry.allowUpdateAlert ? '提醒更新' : '不提醒更新'}
          onPress={() => setSourceUpdateAlert(entry.id, !entry.allowUpdateAlert)}
          accessibilityState={{ checked: entry.allowUpdateAlert }}
        />
        <View style={styles.flex} />
        <Tool icon="trash" label="删除" onPress={onRemove} />
      </View>
    </View>
  );
}

function Platforms({ sources }: { sources: Record<string, { qualitys: string[] }> }) {
  const rows = PLATFORMS.filter(([k]) => sources[k]?.qualitys.length);
  if (!rows.length) {
    return (
      <Text variant="uiSmall" ink="inkFaint" style={styles.plats}>
        这个音源没有声明支持的平台
      </Text>
    );
  }
  return (
    <View style={styles.plats}>
      {rows.map(([k, name]) => (
        <View key={k} style={styles.platRow}>
          <Text variant="uiSmall" ink="inkBody" style={styles.platName}>
            {name}
          </Text>
          <Text variant="meta" ink="inkFaint" style={styles.flex}>
            {sources[k]!.qualitys.map((q) => QUALITY_LABEL[q] ?? q).join(' · ')}
          </Text>
        </View>
      ))}
    </View>
  );
}

function Pill({ icon, label, onPress }: { icon: IconName; label: string; onPress: () => void }) {
  const { colors } = useTheme();
  // 外面包一层只占胶囊大小的 View，否则整行宽度都能点到
  return (
    <View style={styles.pillWrap}>
      <Pressable onPress={onPress} accessibilityRole="button" style={[styles.pill, { borderColor: colors.hairStrong }]}>
        <Icon name={icon} size={15} />
        <Text variant="ui" ink="inkStrong">
          {label}
        </Text>
      </Pressable>
    </View>
  );
}

function Tool({
  icon,
  label,
  onPress,
  accessibilityState,
}: {
  icon: IconName;
  label: string;
  onPress: () => void;
  accessibilityState?: { checked: boolean };
}) {
  return (
    <Pressable onPress={onPress} accessibilityRole={accessibilityState ? 'switch' : 'button'} accessibilityState={accessibilityState} style={styles.tool}>
      <Icon name={icon} size={14} ink="inkFaint" />
      <Text variant="uiSmall" ink="inkMuted">
        {label}
      </Text>
    </Pressable>
  );
}

function ImportRow({ icon, label, hint, busy, onPress }: { icon: 'file' | 'link'; label: string; hint: string; busy?: boolean; onPress: () => void }) {
  return (
    <Pressable onPress={onPress} disabled={busy} accessibilityRole="button">
      <View style={styles.importRow}>
        {busy ? <Spinner size={19} /> : <Icon name={icon} size={19} ink="inkMuted" />}
        <Text variant="body" ink="ink" style={styles.flex}>
          {label}
        </Text>
        <Text variant="duration" ink="inkFaint">
          {hint}
        </Text>
      </View>
    </Pressable>
  );
}

/** 单选圈左边留的宽度：14 的圈 + 16 的间距，和示例的 padding-left: 30px 一致 */
const RADIO = 14;
const INDENT = RADIO + space.l;

const styles = StyleSheet.create({
  fill: { flex: 1 },
  flex: { flex: 1, minWidth: 0 },
  shrink: { flexShrink: 1 },
  head: { paddingHorizontal: layout.pagePad, paddingBottom: space.s },
  titleRow: { flexDirection: 'row', alignItems: 'baseline', gap: 10, marginVertical: 10 },
  lede: { lineHeight: 23 },
  list: { marginTop: space.xl, marginHorizontal: layout.pagePad },
  sep: { height: hairline },
  empty: { paddingVertical: 18, lineHeight: 21 },
  src: { flexDirection: 'row', gap: space.l, paddingTop: 18, paddingBottom: space.m },
  radio: { width: RADIO, height: RADIO, marginTop: 5, borderRadius: radius.pill, borderWidth: hairline, alignItems: 'center', justifyContent: 'center' },
  radioDot: { width: 6, height: 6, borderRadius: radius.pill },
  srcTop: { flexDirection: 'row', alignItems: 'baseline', gap: 10 },
  srcMeta: { flexDirection: 'row', alignItems: 'center', gap: 6, marginTop: space.xs },
  desc: { marginTop: space.xs },
  plats: { marginTop: space.m, gap: 7 },
  platRow: { flexDirection: 'row', alignItems: 'baseline' },
  platName: { width: 64 },
  indent: { marginLeft: INDENT },
  err: { flexDirection: 'row', alignItems: 'flex-start', gap: 6 },
  pillWrap: { alignSelf: 'flex-start' },
  pill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.s,
    height: 38,
    marginTop: space.m,
    paddingLeft: 13,
    paddingRight: space.l,
    borderWidth: hairline,
    borderRadius: radius.pill,
  },
  tools: { flexDirection: 'row', alignItems: 'center', marginTop: space.xs, marginBottom: space.s },
  tool: { flexDirection: 'row', alignItems: 'center', gap: space.xs, paddingVertical: space.m, paddingRight: space.l },
  imports: { marginTop: 34, marginHorizontal: layout.pagePad },
  importsTitle: { marginBottom: space.xs },
  importRow: { height: 56, flexDirection: 'row', alignItems: 'center', gap: 14 },
  foot: { marginTop: 18, marginHorizontal: layout.pagePad, lineHeight: 20 },
  topFill: { position: 'absolute', left: 0, right: 0, top: 0 },
  bar: { position: 'absolute', left: space.s, height: layout.headerHeight, justifyContent: 'center' },
  back: { width: space.xxxl + space.xs, height: space.xxxl + space.xs, alignItems: 'center', justifyContent: 'center' },
});
