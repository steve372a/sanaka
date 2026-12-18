import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useT } from '../hooks/useT';
import { usePresence } from '../hooks/usePresence';
import './bios-menu.css';

export type FirmwareKey = 'f2' | 'f12';

export function BiosChoices({ select, disabled = false }: {
  select: (key: FirmwareKey) => void;
  disabled?: boolean;
}) {
  const t = useT();
  return <>{(['f2','f12'] as const).map(key =>
    <button className="console-dropdown__item bios-choice" type="button" role="menuitem" key={key}
      disabled={disabled} onClick={() => select(key)}>
      <span>{t(`console.bios.${key}`)}</span><kbd>{key.toUpperCase()}</kbd>
    </button>)}</>;
}

export function BiosConfirm({ target, close, restart }: {
  target: FirmwareKey | null;
  close: () => void;
  restart: (key: FirmwareKey) => Promise<unknown>;
}) {
  const t = useT();
  const dialog = useRef<HTMLDialogElement>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);
  const last = useRef<FirmwareKey>('f2');
  const presence = usePresence(!!target);
  useEffect(() => {
    if (target) { last.current = target; setError(false); }
  }, [target]);
  useEffect(() => {
    const el = dialog.current;
    if (!el || !presence.mounted) return;
    el.showModal?.();
    const back = (e: Event) => {
      e.preventDefault(); e.stopImmediatePropagation();
      el.dispatchEvent(new Event('cancel', { cancelable: true }));
    };
    window.addEventListener('android:back', back, true);
    return () => { el.close?.(); window.removeEventListener('android:back', back, true); };
  }, [presence.mounted]);
  if (!presence.mounted) return null;
  const confirm = async () => {
    if (busy || !target || error) return;
    setBusy(true);
    try { await restart(target); close(); }
    catch { setError(true); }
    finally { setBusy(false); }
  };
  return createPortal(<dialog ref={dialog} className="bios-confirm" data-visible={presence.visible}
    aria-labelledby="bios-title" aria-describedby="bios-description" aria-modal="true"
    onCancel={event => { event.preventDefault(); if (!busy) close(); }}>
    <h2 id="bios-title">{t(`console.bios.${target ?? last.current}`)}</h2>
    <p id="bios-description" aria-live="polite">{t(`console.bios.${error ? 'error' : busy ? 'busy' : 'confirm'}`)}</p>
    <div>
      <button type="button" className="button button--secondary" disabled={busy} onClick={close}>
        {t(error ? 'app.confirm' : 'app.cancel')}
      </button>
      {!error && <button type="button" className="button button--danger" disabled={busy || !target} onClick={confirm}>
        {t('console.bios.continue')}
      </button>}
    </div>
  </dialog>, document.body);
}
