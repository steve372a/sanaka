import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import type { SnapshotOperation, SnapshotRequest, SnapshotResult, VmSnapshot } from '../types/electron';
import { useT } from '../hooks/useT';
import '../styles/snapshots.css';

type Selection = { operation: 'load' | 'delete'; item: VmSnapshot };

export function Snapshots({ machineId, close, request }: {
  machineId: string; close: () => void; request?: (payload: SnapshotRequest) => Promise<SnapshotResult>;
}) {
  const t = useT();
  const text = (key: string) => t(`console.snapshots.${key}`);
  const dialog = useRef<HTMLDialogElement>(null);
  const [items, setItems] = useState<VmSnapshot[] | null>(null);
  const [pending, setPending] = useState<SnapshotOperation | null>(null);
  const [selection, setSelection] = useState<Selection | null>(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const locked = useRef(false);
  const timestamp = (item: VmSnapshot) => new Date(item.time).toLocaleString();
  const latest = items?.find(item => item.compatible);

  async function run(operation: SnapshotOperation, tag?: string) {
    if (locked.current) return;
    locked.current = true;
    setSelection(null);
    setPending(operation);
    setNotice('');
    setError('');
    try {
      const result = await (request ?? window.electronAPI.runtime.snapshot!)({ machineId, operation, tag });
      if (result.ok) {
        setItems(result.items);
        if (operation !== 'list') setNotice(operation + 'Done');
      } else {
        setItems(null);
        setError(result.error);
      }
    } catch {
      setItems(null);
      setError('failed');
    } finally {
      locked.current = false;
      setPending(null);
    }
  }
  const dismiss = () => {
    if (locked.current && pending !== 'list') return;
    if (selection) setSelection(null);
    else close();
  };
  useEffect(() => {
    const el = dialog.current!;
    el.showModal();
    void run('list');
    return () => el.close();
  }, []);
  useEffect(() => {
    const back = (e: Event) => { e.preventDefault(); dismiss(); };
    window.addEventListener('android:back', back);
    return () => window.removeEventListener('android:back', back);
  });
  return createPortal(
    <dialog className="vm-snapshots" ref={dialog} aria-labelledby="snapshots-heading"
      onCancel={e => { e.preventDefault(); dismiss(); }}>
      <h2 id="snapshots-heading">{text(selection ? selection.operation + 'Title' : 'title')}</h2>
      <div className="vm-snapshots__body">
        {pending && <div role="status">{text(pending + 'Pending')}<progress /></div>}
        {error && <p role="alert">{text(error)}</p>}
        {selection && <><strong>{timestamp(selection.item)}</strong><p>{text(selection.operation + 'Warning')}</p></>}
        {!pending && !selection && items && <>
          {notice && <p role="status">{text(notice)}</p>}
          <p>{text('hint')}</p>
          <button className={'button button--primary' + (latest ? ' vm-snapshots__paired' : '')} onClick={() => void run('save')}>{text('save')}</button>
          {latest && <button className="vm-snapshots__quick" onClick={() => setSelection({operation:'load',item:latest})}>
            {text('quick')} · {timestamp(latest)}
          </button>}
          {!items.length && <p>{text('empty')}</p>}
          {items.map(item => <div key={item.tag} className="vm-snapshots__row">
            <span>{timestamp(item)}{!item.compatible && <small>{text('incompatible')}</small>}</span>
            <button disabled={!item.compatible} onClick={() => setSelection({operation:'load',item})}>{text('load')}</button>
            <button className="vm-snapshots__danger" onClick={() => setSelection({operation:'delete',item})}>{text('delete')}</button>
          </div>)}
        </>}
      </div>
      <footer>
        {error && error !== 'disk' && <button onClick={() => void run('list')}>{text('retry')}</button>}
        <button disabled={!!pending && pending!=='list'} onClick={dismiss}>{t(selection?'app.cancel':'app.close')}</button>
        {selection && <button className="vm-snapshots__danger" onClick={() => void run(selection.operation, selection.item.tag)}>
          {text(selection.operation)}
        </button>}
      </footer>
    </dialog>, document.body
  );
}
