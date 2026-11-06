/**
 * 音源的全局部分，挂在 AppShell 里（面板之上、提示条之下）：
 * - 首屏入场结束后启动当前音源（TECH.md §5 第 7 条：首屏不跑音源脚本）
 * - 音源页的对话框：从链接导入、删除确认
 * - 当前音源的更新提示（PRD F1）
 *
 * 对话框从顶部落下，停在提示条下面：输入链接时不会被键盘挡住，导入失败的提示条也不会盖住它。
 */
import { useEffect, useState } from 'react';
import { Linking, ScrollView, StyleSheet, useWindowDimensions, View } from 'react-native';

import { DialogActions as Actions, DialogButton as Button, DialogFrame, DialogInput, DialogText, dialogStyles } from '@/features/common/Dialog';
import { usePlayer } from '@/store/player';
import { dismissSourceAlert, errorText, removeSource, setSourceUpdateAlert, startSources, useSources } from '@/store/sources';
import { Kicker, Text } from '@/ui/components';
import { duration, space } from '@/ui/tokens';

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

// ---------------------------------------------------------------- 从链接导入

function UrlImport() {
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
      <DialogInput
        value={url}
        onChangeText={setUrl}
        onSubmitEditing={submit}
        editable={!busy}
        autoCapitalize="none"
        keyboardType="url"
        placeholder="https://…/latest.js"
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
      <DialogText>脚本会从这台手机上删掉，以后要用得重新导入。{consequence}</DialogText>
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
  title: dialogStyles.title,
  para: dialogStyles.para,
  log: { paddingVertical: space.xs },
  url: { marginTop: space.s },
});
