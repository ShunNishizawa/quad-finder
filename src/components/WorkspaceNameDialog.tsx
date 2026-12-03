import { useLayoutEffect, useRef, useState, type KeyboardEvent } from 'react';
import { useStore, type WorkspaceDialog } from '../lib/store';

const TITLES = {
  new: '新しいワークスペース',
  'save-as': '新しいワークスペースとして保存',
  rename: 'ワークスペースの名前を変更',
};

export function WorkspaceNameDialog({ dialog }: { dialog: WorkspaceDialog }) {
  const [name, setName] = useState(dialog.initialName);
  const input = useRef<HTMLInputElement>(null);
  const s = useStore.getState();
  const close = () => s.setWorkspaceDialog(null);

  useLayoutEffect(() => {
    const previous = document.activeElement;
    input.current?.focus();
    input.current?.select();
    return () => {
      if (previous instanceof HTMLElement) previous.focus();
    };
  }, []);

  const confirm = () => {
    const trimmed = name.trim();
    if (!trimmed) return;
    if (dialog.kind === 'rename') s.renameWorkspace(dialog.workspaceId, trimmed);
    else if (dialog.kind === 'new') s.newWorkspace(trimmed);
    else s.saveWorkspaceAs(trimmed);
    close();
  };

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    // WebKitでは変換確定のEnterが isComposing=false・keyCode 229 で届く
    if (e.nativeEvent.isComposing || e.keyCode === 229) return;
    if (e.key === 'Escape') {
      e.preventDefault();
      close();
    } else if (e.key === 'Enter' && e.target === input.current) {
      e.preventDefault();
      confirm();
    } else if (e.key === 'Tab') {
      const items = e.currentTarget.querySelectorAll<HTMLElement>('input, button:not(:disabled)');
      const index = Array.from(items).findIndex((item) => item === e.target);
      const next = (index + (e.shiftKey ? -1 : 1) + items.length) % items.length;
      e.preventDefault();
      items[next]?.focus();
    }
  };

  return (
    <div className="settings-backdrop" onMouseDown={(e) => e.target === e.currentTarget && close()}>
      <div
        className="settings workspace-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="workspace-dialog-title"
        onKeyDown={onKeyDown}
      >
        <header className="settings-head">
          <h2 id="workspace-dialog-title">{TITLES[dialog.kind]}</h2>
        </header>
        <label className="workspace-name-field">
          名前
          <input ref={input} value={name} onChange={(e) => setName(e.target.value)} />
        </label>
        <footer className="settings-foot">
          <button type="button" onClick={close}>キャンセル</button>
          <button type="button" className="primary" disabled={!name.trim()} onClick={confirm}>
            {dialog.kind === 'new' ? '作成' : '保存'}
          </button>
        </footer>
      </div>
    </div>
  );
}
