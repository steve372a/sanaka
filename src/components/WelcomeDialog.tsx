import { useEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import { useT } from '../hooks/useT';
import { WelcomeTour } from './WelcomeTour';

interface WelcomeDialogProps {
  open: boolean;
  onClose: () => void;
  onDismissUntilNextVersion?: () => void;
}

function CloseIcon() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
      <path d="M6 6 18 18M18 6 6 18" />
    </svg>
  );
}

export function WelcomeDialog({ open, onClose, onDismissUntilNextVersion }: WelcomeDialogProps) {
  const t = useT();
  const closeRef = useRef<HTMLButtonElement>(null);
  const restoreFocusRef = useRef<HTMLElement | null>(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useEffect(() => {
    if (!open) return;
    restoreFocusRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    closeRef.current?.focus();

    const back = (event: Event) => {
      event.preventDefault();
      event.stopImmediatePropagation();
      onCloseRef.current();
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') back(event);
      if (event.key !== 'Tab') return;
      const buttons = closeRef.current?.closest('section')?.querySelectorAll('button');
      if (!buttons?.length) return;
      const first = buttons[0], last = buttons[buttons.length - 1];
      if (document.activeElement === (event.shiftKey ? first : last)) {
        event.preventDefault();
        (event.shiftKey ? last : first).focus();
      }
    };
    window.addEventListener('android:back', back, true);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('android:back', back, true);
      document.removeEventListener('keydown', onKeyDown);
      restoreFocusRef.current?.focus();
    };
  }, [open]);

  if (!open) return null;

  return createPortal(
    <div className="welcome-backdrop" role="presentation" onMouseDown={(event) => {
      if (event.target === event.currentTarget) onClose();
    }}>
      <section className="welcome-dialog" role="alertdialog" aria-modal="true" aria-labelledby="welcome-dialog-title">
        <header className="welcome-dialog__header">
          <h2 id="welcome-dialog-title">{t('app.welcome.title')}</h2>
          <p className="welcome-dialog__subtitle">{t('app.welcome.subtitle')}</p>
          <button ref={closeRef} className="icon-button welcome-dialog__close" type="button" aria-label={`${t('app.welcome.close')} ${t('app.welcome.title')}`} onClick={onClose}>
            <CloseIcon />
          </button>
        </header>
        <WelcomeTour />
        <footer className="welcome-dialog__actions">
          {onDismissUntilNextVersion && <button className="button button--secondary" type="button" onClick={onDismissUntilNextVersion}>{t('app.welcome.dismissUntilNextVersion')}</button>}
          <button className="button button--primary" type="button" aria-label={`${t('app.welcome.close')} ${t('app.welcome.title')}`} onClick={onClose}>{t('app.welcome.close')}</button>
        </footer>
      </section>
    </div>, document.body
  );
}
