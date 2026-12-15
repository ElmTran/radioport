import { useEffect, useRef, useState } from 'react';
import { AppState } from 'react-native';
import { create } from 'zustand';

import { checkAppUpdate, type AppUpdate } from '@/core/update';
import { DialogActions, DialogButton, DialogFrame, DialogHead, DialogText } from '@/features/common/Dialog';
import { ensurePlatform } from '@/platform';
import { clearUpdateFile, downloadUpdate, installUpdate, openInstallSettings } from '@/platform/update';
import { usePlayer } from '@/store/player';
import { formatBytes } from '@/store/settings';
import { duration } from '@/ui/tokens';

export const useUpdate = create<{ checking: boolean; update: AppUpdate | null }>(() => ({ checking: false, update: null }));
const clear = () => useUpdate.setState({ update: null });

export async function checkForUpdates(manual: boolean) {
  const { checking, update } = useUpdate.getState();
  const { showToast } = usePlayer.getState();
  if (update) return;
  if (checking) {
    if (manual) showToast('正在检查更新');
    return;
  }
  useUpdate.setState({ checking: true });
  try {
    ensurePlatform();
    const next = await checkAppUpdate(manual);
    if (next) useUpdate.setState({ update: next });
    else if (manual) showToast('已是最新版本');
  } catch {
    if (manual) showToast('检查更新失败', '请检查网络后重试');
  } finally {
    useUpdate.setState({ checking: false });
  }
}

export function AppUpdateLayer() {
  const update = useUpdate((s) => s.update);
  useEffect(() => {
    // 上次已交给系统安装的文件留到下次启动再清理。
    clearUpdateFile();
    const id = setTimeout(() => void checkForUpdates(false), duration.intro + duration.open);
    const listener = AppState.addEventListener('change', (state) => {
      if (state === 'active') void checkForUpdates(false);
    });
    return () => {
      clearTimeout(id);
      listener.remove();
    };
  }, []);
  return update ? <UpdateDialog update={update} /> : null;
}

type Step = 'offer' | 'downloading' | 'verifying' | 'permission' | 'ready' | 'signature' | 'invalid' | 'failed';

function UpdateDialog({ update }: { update: AppUpdate }) {
  const [step, setStep] = useState<Step>('offer');
  const [percent, setPercent] = useState(0);
  const [closing, setClosing] = useState(false);
  const task = useRef<AbortController | null>(null);
  const busy = step === 'downloading' || step === 'verifying';
  const close = () => {
    if (step === 'verifying') return;
    task.current?.abort();
    if (!task.current) clearUpdateFile();
    setClosing(true);
  };

  const proceed = async () => {
    if (task.current || closing) return;
    const controller = new AbortController();
    task.current = controller;
    try {
      if (step === 'permission') {
        await openInstallSettings();
        setStep('ready');
        return;
      }
      if (step !== 'ready') {
        setPercent(0);
        setStep('downloading');
        await downloadUpdate(update, controller.signal, setPercent);
        if (controller.signal.aborted) return;
      }
      setStep('verifying');
      const result = await installUpdate(update);
      if (result === 'opened') setClosing(true);
      else setStep(result);
    } catch {
      if (!controller.signal.aborted) setStep('failed');
    } finally {
      if (controller.signal.aborted) clearUpdateFile();
      task.current = null;
    }
  };

  const [message, action] = ({
    offer: [`安装包 ${formatBytes(update.size)}，下载并校验后由系统确认安装。`, '立即更新'],
    downloading: [`正在下载 ${percent}%`, '下载中'],
    verifying: ['正在核对安装包和应用签名。', '校验中'],
    permission: ['请在系统设置中允许 Radioport 安装应用，然后返回继续安装。', '去授权'],
    ready: ['安装包已下载，点击下方按钮继续安装。', '继续安装'],
    signature: ['安装包与当前应用的签名不同，无法覆盖更新。请勿卸载，以免丢失数据。', ''],
    invalid: ['安装包校验未通过，请重新下载。', '重新下载'],
    failed: ['更新失败，请检查网络和存储空间后重试。', '重试'],
  } as const)[step];

  return (
    <DialogFrame closing={closing} onRequestClose={close} onClosed={clear}>
      <DialogHead kicker="应用更新" title={`发现新版本 v${update.version}`} />
      <DialogText>{message}</DialogText>
      <DialogActions>
        <DialogButton label={step === 'offer' ? '稍后再说' : step === 'downloading' ? '取消下载' : '关闭'} disabled={step === 'verifying'} onPress={close} />
        {action ? <DialogButton label={action} primary busy={busy} onPress={proceed} /> : null}
      </DialogActions>
    </DialogFrame>
  );
}
