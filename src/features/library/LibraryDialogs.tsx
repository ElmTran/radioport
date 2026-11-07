/**
 * 歌单管理的对话框：新建、重命名、删除。挂在 AppShell 里，在面板之上。
 */
import { useState } from 'react';

import { parseListInput } from '@/core/music/list-link';
import { DialogActions, DialogButton, DialogFrame, DialogHead, DialogInput, DialogText } from '@/features/common/Dialog';
import { platformName } from '@/features/common/PlatformTabs';
import { useShell } from '@/features/shell/state';
import { addToPlaylist, createPlaylist, deletePlaylist, moveToPlaylist, removeFromHistory, removeFromPlaylist, renamePlaylist } from '@/store/library';
import { usePlayer } from '@/store/player';

import { finishLxImport, useLibraryDialog, type LibraryDialog } from './actions';

/** 太长的名字在歌单墙上也放不下 */
const NAME_MAX = 40;
/** 冲突提示里最多列几个歌单名 */
const CONFLICT_NAMES_SHOWN = 3;

export function LibraryDialogs() {
  const dialog = useLibraryDialog((s) => s.dialog);
  const closing = useLibraryDialog((s) => s.closing);
  const close = useLibraryDialog((s) => s.close);
  const clear = useLibraryDialog((s) => s.clear);
  if (!dialog) return null;
  return (
    <DialogFrame key={dialog.kind} closing={closing} onRequestClose={close} onClosed={clear}>
      {dialog.kind === 'create' ? (
        <Create dialog={dialog} />
      ) : dialog.kind === 'rename' ? (
        <Rename dialog={dialog} />
      ) : dialog.kind === 'delete' ? (
        <Delete dialog={dialog} />
      ) : dialog.kind === 'remove-songs' ? (
        <RemoveSongs dialog={dialog} />
      ) : dialog.kind === 'import-conflict' ? (
        <ImportConflict dialog={dialog} />
      ) : (
        <OpenList dialog={dialog} />
      )}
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

function RemoveSongs({ dialog }: { dialog: Extract<LibraryDialog, { kind: 'remove-songs' }> }) {
  const close = useLibraryDialog((s) => s.close);
  const showToast = usePlayer((s) => s.showToast);
  const { playlistId, songIds, name } = dialog;
  const n = songIds.length;
  const what = name ? `「${name}」` : ` ${n} 首`;
  const confirm = () => {
    if (playlistId === null) removeFromHistory(songIds);
    else removeFromPlaylist(playlistId, songIds);
    close();
    dialog.onDone?.();
    showToast(playlistId === null ? `已从最近播放移除${what}` : `已从歌单移除${what}`);
  };
  return (
    <>
      <DialogHead kicker="移除歌曲" title={name ? `移除「${name}」？` : `移除 ${n} 首歌？`} />
      <DialogText>{playlistId === null ? '只是从最近播放里移除，不影响歌单。' : '只是从这个歌单移除，不影响其他歌单和最近播放。'}</DialogText>
      <DialogActions>
        <DialogButton label="取消" onPress={close} />
        <DialogButton label="移除" primary onPress={confirm} />
      </DialogActions>
    </>
  );
}

function ImportConflict({ dialog }: { dialog: Extract<LibraryDialog, { kind: 'import-conflict' }> }) {
  const close = useLibraryDialog((s) => s.close);
  const { result, names } = dialog;
  const shown = names.slice(0, CONFLICT_NAMES_SHOWN).map((n) => `「${n}」`).join('、');
  const rest = names.length > CONFLICT_NAMES_SHOWN ? ` 等 ${names.length} 个歌单` : '';
  const finish = (mode: 'merge' | 'replace') => () => {
    close();
    finishLxImport(result, mode);
  };
  return (
    <>
      <DialogHead kicker="导入 LX 数据" title="有歌单已经存在" />
      <DialogText>
        {shown}
        {rest}已经导入过。合并只添加没有的歌，覆盖会换成备份里的内容。「我喜欢」总是合并。
      </DialogText>
      <DialogActions>
        <DialogButton label="取消" onPress={close} />
        <DialogButton label="覆盖" onPress={finish('replace')} />
        <DialogButton label="合并" primary onPress={finish('merge')} />
      </DialogActions>
    </>
  );
}

function OpenList({ dialog }: { dialog: Extract<LibraryDialog, { kind: 'open-list' }> }) {
  const close = useLibraryDialog((s) => s.close);
  const push = useShell((s) => s.push);
  const [text, setText] = useState('');
  const parsed = parseListInput(text, dialog.fallback);
  const submit = () => {
    if (!parsed) return;
    close();
    // 名字和封面等详情页取到以后再换上；打不开也在详情页报错，可以重试
    push({ kind: 'songlist', item: { id: parsed.id, name: '歌单', author: '', img: null, desc: null, source: parsed.source } });
  };
  return (
    <>
      <DialogHead kicker="打开歌单" title="粘贴歌单链接或 ID" />
      <DialogText>可以直接粘贴 App 分享出来的那段话。认不出平台时按{platformName(dialog.fallback)}打开。</DialogText>
      <DialogInput value={text} onChangeText={setText} onSubmitEditing={submit} autoCapitalize="none" placeholder="https://…" />
      <DialogActions>
        <DialogButton label="取消" onPress={close} />
        <DialogButton label={parsed ? `打开${platformName(parsed.source)}歌单` : '打开'} primary disabled={!parsed} onPress={submit} />
      </DialogActions>
    </>
  );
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
