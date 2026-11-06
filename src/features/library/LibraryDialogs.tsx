/**
 * 歌单管理的对话框：新建、重命名、删除。挂在 AppShell 里，在面板之上。
 */
import { useState } from 'react';

import { DialogActions, DialogButton, DialogFrame, DialogHead, DialogInput, DialogText } from '@/features/common/Dialog';
import { useShell } from '@/features/shell/state';
import { addToPlaylist, createPlaylist, deletePlaylist, moveToPlaylist, renamePlaylist } from '@/store/library';
import { usePlayer } from '@/store/player';

import { useLibraryDialog, type LibraryDialog } from './actions';

/** 太长的名字在歌单墙上也放不下 */
const NAME_MAX = 40;

export function LibraryDialogs() {
  const dialog = useLibraryDialog((s) => s.dialog);
  const closing = useLibraryDialog((s) => s.closing);
  const close = useLibraryDialog((s) => s.close);
  const clear = useLibraryDialog((s) => s.clear);
  if (!dialog) return null;
  return (
    <DialogFrame key={dialog.kind} closing={closing} onRequestClose={close} onClosed={clear}>
      {dialog.kind === 'create' ? <Create dialog={dialog} /> : dialog.kind === 'rename' ? <Rename dialog={dialog} /> : <Delete dialog={dialog} />}
    </DialogFrame>
  );
}

function NameForm({ kicker, title, initial, confirm, onSubmit }: { kicker: string; title: string; initial: string; confirm: string; onSubmit: (name: string) => void }) {
  const close = useLibraryDialog((s) => s.close);
  const [name, setName] = useState(initial);
  const trimmed = name.trim();
  const valid = trimmed.length > 0;
  const submit = () => {
    if (!valid) return;
    onSubmit(trimmed);
    close();
  };
  return (
    <>
      <DialogHead kicker={kicker} title={title} />
      <DialogInput value={name} onChangeText={setName} onSubmitEditing={submit} maxLength={NAME_MAX} placeholder="歌单名称" />
      <DialogActions>
        <DialogButton label="取消" onPress={close} />
        <DialogButton label={confirm} primary disabled={!valid} onPress={submit} />
      </DialogActions>
    </>
  );
}

function Create({ dialog }: { dialog: Extract<LibraryDialog, { kind: 'create' }> }) {
  const { songs, moveFrom, onDone } = dialog;
  const showToast = usePlayer((s) => s.showToast);
  return (
    <NameForm
      kicker="新建歌单"
      title={songs?.length ? `新建歌单，放入 ${songs.length} 首` : '给歌单起个名字'}
      initial=""
      confirm="新建"
      onSubmit={(name) => {
        const id = createPlaylist(name);
        if (songs?.length) {
          if (moveFrom) moveToPlaylist(moveFrom, id, songs);
          else addToPlaylist(id, songs);
          showToast(`已${moveFrom ? '移动' : '添加'} ${songs.length} 首到「${name}」`);
        } else {
          showToast(`已新建「${name}」`);
        }
        onDone?.();
      }}
    />
  );
}

function Rename({ dialog }: { dialog: Extract<LibraryDialog, { kind: 'rename' }> }) {
  return <NameForm kicker="重命名歌单" title={`「${dialog.name}」`} initial={dialog.name} confirm="保存" onSubmit={(name) => renamePlaylist(dialog.id, name)} />;
}

function Delete({ dialog }: { dialog: Extract<LibraryDialog, { kind: 'delete' }> }) {
  const close = useLibraryDialog((s) => s.close);
  const pop = useShell((s) => s.pop);
  const showToast = usePlayer((s) => s.showToast);
  const confirm = () => {
    deletePlaylist(dialog.id);
    close();
    // 删除只能从这个歌单的详情页发起，删完退回去
    pop();
    showToast(`已删除「${dialog.name}」`);
  };
  return (
    <>
      <DialogHead kicker="删除歌单" title={`删除「${dialog.name}」？`} />
      <DialogText>{dialog.count ? `歌单里的 ${dialog.count} 首歌会一起移除，不影响其他歌单和最近播放。` : '这个歌单是空的。'}</DialogText>
      <DialogActions>
        <DialogButton label="取消" onPress={close} />
        <DialogButton label="删除" primary onPress={confirm} />
      </DialogActions>
    </>
  );
}
