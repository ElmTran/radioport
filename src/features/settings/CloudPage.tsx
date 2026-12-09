/**
 * 设置 · 云端转存（Cloudflare R2）：配置私有存储桶与 API 密钥、开关、测试连接、同步索引、队列状态。
 * 版式和设置页、音源页一致：推入页、左上角返回、kicker 分节、发丝线分隔。
 */
import { Children, Fragment, useCallback, useEffect, useState, type ReactNode } from 'react';
import { Keyboard, ScrollView, StyleSheet, TextInput, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { isValidR2Config, type R2Config } from '@/core/cloud';
import { useCloud } from '@/store/cloud';
import { usePlayer } from '@/store/player';
import { formatBytes } from '@/store/settings';
import { Icon, Kicker, Pressable, Spinner, Text } from '@/ui/components';
import { useTheme } from '@/ui/theme';
import { hairline, icon, layout, radius, space, type } from '@/ui/tokens';

import { useShell } from '../shell/state';
import { ScanQrOverlay, ShareQrOverlay } from './CloudQr';
import { Toggle } from './controls';

export function CloudPage({ bottomInset }: { bottomInset: number }) {
  const insets = useSafeAreaInsets();
  const { colors } = useTheme();
  const pop = useShell((s) => s.pop);
  const showToast = usePlayer((s) => s.showToast);

  const config = useCloud((s) => s.config);
  const stats = useCloud((s) => s.stats);
  const syncing = useCloud((s) => s.syncing);
  const testing = useCloud((s) => s.testing);
  const lastError = useCloud((s) => s.lastError);
  const updateConfig = useCloud((s) => s.updateConfig);
  const refreshStats = useCloud((s) => s.refreshStats);
  const testConnection = useCloud((s) => s.testConnection);
  const syncNow = useCloud((s) => s.syncNow);
  const retryFailed = useCloud((s) => s.retryFailed);

  const [accountId, setAccountId] = useState(config.accountId);
  const [bucket, setBucket] = useState(config.bucket);
  const [accessKeyId, setAccessKeyId] = useState(config.accessKeyId);
  const [secretAccessKey, setSecretAccessKey] = useState(config.secretAccessKey);
  const [qr, setQr] = useState<'scan' | 'share' | null>(null);
  const closeQr = useCallback(() => setQr(null), []);

  /** 扫到配置：先填进输入框，测试连接通过才保存；失败时留在输入框里，方便看哪里不对 */
  const onScanned = useCallback(
    (scanned: R2Config) => {
      setQr(null);
      setAccountId(scanned.accountId);
      setBucket(scanned.bucket);
      setAccessKeyId(scanned.accessKeyId);
      setSecretAccessKey(scanned.secretAccessKey);
      void testConnection(scanned).then((res) => {
        if (res.ok) {
          updateConfig(scanned);
          showToast('已导入 R2 配置', `连接成功，存储桶「${scanned.bucket}」。打开上面的开关就能开始转存`);
        } else {
          showToast('已填入扫到的配置，但连接失败', res.error);
        }
      });
    },
    [testConnection, updateConfig, showToast],
  );

  useEffect(() => {
    refreshStats();
  }, [refreshStats]);

  const draft = { accountId: accountId.trim(), bucket: bucket.trim(), accessKeyId: accessKeyId.trim(), secretAccessKey: secretAccessKey.trim() };
  const draftValid = isValidR2Config(draft);
  const dirty =
    draft.accountId !== config.accountId ||
    draft.bucket !== config.bucket ||
    draft.accessKeyId !== config.accessKeyId ||
    draft.secretAccessKey !== config.secretAccessKey;

  const saveDraft = () => {
    Keyboard.dismiss();
    updateConfig(draft);
    showToast('已保存 R2 配置');
  };

  const handleToggleEnabled = () => {
    if (!config.enabled && !isValidR2Config(draft)) {
      showToast('请先填写完整的 R2 配置');
      return;
    }
    Keyboard.dismiss();
    updateConfig({ ...draft, enabled: !config.enabled });
  };

  const handleTest = async () => {
    if (testing) return;
    Keyboard.dismiss();
    const res = await testConnection(draft);
    if (res.ok) showToast('连接成功', '存储桶和密钥校验通过');
    else showToast('连接失败', res.error);
  };

  const handleSync = async () => {
    if (syncing) return;
    if (dirty && draftValid) updateConfig(draft);
    const res = await syncNow();
    if (res.ok) showToast('云端索引已同步', `当前共 ${res.count} 首`);
    else showToast('同步失败', res.error);
  };

  const handleRetryFailed = () => {
    const n = retryFailed();
    if (n > 0) showToast(`已重新排队 ${n} 首失败任务`);
    else showToast('没有失败的上传任务');
  };

  return (
    <View style={styles.fill}>
      <ScrollView contentContainerStyle={{ paddingBottom: bottomInset }} keyboardShouldPersistTaps="handled">
        <View style={[styles.head, { paddingTop: insets.top + layout.headerHeight + space.l }]}>
          <Text variant="detailTitle" ink="inkStrong">
            Cloudflare R2
          </Text>
        </View>

        <Section title="状态">
          <Row label="启用云端转存" onPress={handleToggleEnabled} switchOn={config.enabled}>
            <Toggle on={config.enabled} />
          </Row>
          <Row label="允许移动网络上传" onPress={() => updateConfig({ allowCellular: !config.allowCellular })} switchOn={config.allowCellular}>
            <Toggle on={config.allowCellular} />
          </Row>
        </Section>

        <Section title="概览">
          <Row label="云端已存" hint={formatBytes(stats.totalBytes)}>
            <Text variant="meta" ink="inkStrong">
              {stats.objectCount} 首
            </Text>
          </Row>
          <Row label="上传队列" hint={stats.failedCount > 0 ? `失败 ${stats.failedCount} 首` : undefined}>
            <Text variant="meta" ink={stats.failedCount > 0 ? 'accent' : 'inkMuted'}>
              待传 {stats.pendingCount}
            </Text>
          </Row>
          <View style={styles.actionsRow}>
            <ActionPill label={syncing ? '正在同步' : '同步索引'} busy={syncing} disabled={!config.enabled || !draftValid} onPress={handleSync} />
            {stats.failedCount > 0 ? <ActionPill label={`重试失败（${stats.failedCount}）`} onPress={handleRetryFailed} /> : null}
          </View>
          {lastError ? (
            <Text variant="uiSmall" ink="accent" style={styles.errorText}>
              最近错误：{lastError}
            </Text>
          ) : null}
        </Section>

        <Section title="存储桶与密钥">
          <Row
            label="扫码导入"
            onPress={() => {
              Keyboard.dismiss();
              setQr('scan');
            }}
          >
            <Icon name="right" size={icon.small} ink="inkFaint" />
          </Row>
          {isValidR2Config(config) ? (
            <Row label="分享配置" onPress={() => setQr('share')}>
              <Icon name="right" size={icon.small} ink="inkFaint" />
            </Row>
          ) : null}
          <Field label="Account ID" value={accountId} onChangeText={setAccountId} placeholder="Account ID" />
          <Field label="Bucket 名称" value={bucket} onChangeText={setBucket} placeholder="Bucket" />
          <Field label="Access Key ID" value={accessKeyId} onChangeText={setAccessKeyId} placeholder="Access Key ID" />
          <Field
            label="Secret Access Key"
            value={secretAccessKey}
            onChangeText={setSecretAccessKey}
            placeholder="Secret Access Key"
            secureTextEntry
          />
          <View style={styles.actionsRow}>
            <ActionPill label="保存配置" disabled={!dirty} primary={dirty && draftValid} onPress={saveDraft} />
            <ActionPill label={testing ? '正在测试' : '测试连接'} busy={testing} disabled={!draftValid} onPress={handleTest} />
          </View>
        </Section>
      </ScrollView>

      <View pointerEvents="none" style={[styles.topFill, { height: insets.top + layout.headerHeight, backgroundColor: colors.bg }]} />
      <View style={[styles.bar, { top: insets.top }]}>
        <Pressable onPress={pop} style={styles.back} accessibilityRole="button" accessibilityLabel="返回">
          <Icon name="left" />
        </Pressable>
      </View>

      {qr === 'scan' ? <ScanQrOverlay onScanned={onScanned} onClose={closeQr} /> : null}
      {qr === 'share' ? <ShareQrOverlay config={config} onClose={closeQr} /> : null}
    </View>
  );
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  const { colors } = useTheme();
  const items = Children.toArray(children).filter(Boolean);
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

function Field({
  label,
  value,
  onChangeText,
  placeholder,
  secureTextEntry,
}: {
  label: string;
  value: string;
  onChangeText: (v: string) => void;
  placeholder: string;
  secureTextEntry?: boolean;
}) {
  const { colors } = useTheme();
  return (
    <View style={styles.field}>
      <Text variant="uiSmall" ink="inkMuted">
        {label}
      </Text>
      <TextInput
        value={value}
        onChangeText={onChangeText}
        placeholder={placeholder}
        placeholderTextColor={colors.inkFaint}
        selectionColor={colors.accent}
        autoCapitalize="none"
        autoCorrect={false}
        secureTextEntry={secureTextEntry}
        style={[styles.input, { color: colors.inkStrong }]}
      />
    </View>
  );
}

function ActionPill({
  label,
  onPress,
  primary,
  busy,
  disabled,
}: {
  label: string;
  onPress: () => void;
  primary?: boolean;
  busy?: boolean;
  disabled?: boolean;
}) {
  const { colors } = useTheme();
  return (
    <Pressable
      onPress={onPress}
      disabled={disabled || busy}
      accessibilityRole="button"
      style={[styles.pill, { borderColor: primary ? colors.accent : colors.hairStrong }]}
    >
      {busy ? <Spinner size={space.m} /> : null}
      <Text variant="ui" ink={disabled ? 'inkFaint' : primary ? 'accent' : 'inkStrong'}>
        {label}
      </Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  flex: { flex: 1, minWidth: 0 },
  head: { paddingHorizontal: layout.pagePad, paddingBottom: space.s },
  section: { marginTop: space.xxl, marginHorizontal: layout.pagePad },
  sectionTitle: { marginBottom: space.s },
  sep: { height: hairline },
  row: { minHeight: layout.rowHeight, flexDirection: 'row', alignItems: 'center', gap: space.l, paddingVertical: space.m },
  hint: { marginTop: space.xs },
  field: { paddingVertical: space.m },
  input: { ...type.body, marginTop: space.xs, paddingHorizontal: 0, paddingVertical: space.xs },
  actionsRow: { flexDirection: 'row', flexWrap: 'wrap', gap: space.s, paddingVertical: space.m },
  pill: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: space.s,
    height: space.xxl + space.xs,
    paddingHorizontal: space.l,
    borderWidth: hairline,
    borderRadius: radius.pill,
  },
  errorText: { paddingBottom: space.m },
  topFill: { position: 'absolute', left: 0, right: 0, top: 0 },
  bar: { position: 'absolute', left: space.s, height: layout.headerHeight, justifyContent: 'center' },
  back: { width: space.xxxl + space.xs, height: space.xxxl + space.xs, alignItems: 'center', justifyContent: 'center' },
});
