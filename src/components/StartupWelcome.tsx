import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useAppStore } from '../store/AppStore';
import { useT } from '../hooks/useT';
import { claimWelcomeForSession, shouldShowWelcomeForVersion } from '../lib/welcomeSession';
import { WelcomeDialog } from './WelcomeDialog';
import { ToolsSky } from './ToolsSky';
import '../styles/enhancements-guide.css';
import '../styles/startup-welcome.css';

const key = 'sanaka.tools.welcome';
function preference() {
  try { return window.SanakaNative ? window.SanakaNative.read(key) : localStorage.getItem(key); }
  catch { return null; }
}
function remember(value: 'seen' | 'never') {
  try {
    if (window.SanakaNative) return window.SanakaNative.write(key, value);
    localStorage.setItem(key, value);
    return true;
  } catch { return false; }
}

export function StartupWelcome() {
  const { appMeta, settings, persistSettings } = useAppStore();
  const [page, setPage] = useState<'version' | 'tools' | null>(null);
  const next = () => setPage(preference() === 'never' ? null : 'tools');
  useEffect(() => {
    if (!appMeta?.version || !claimWelcomeForSession()) return;
    if (shouldShowWelcomeForVersion(settings.welcomeDismissedVersion, appMeta.version)) setPage('version');
    else next();
  }, [appMeta?.version, settings.welcomeDismissedVersion]);
  useEffect(() => {
    if (page !== 'tools') return;
    const back = (event: Event) => {
      event.stopImmediatePropagation();
      event.preventDefault();
      setPage(null);
    };
    window.addEventListener('android:back', back, true);
    return () => window.removeEventListener('android:back', back, true);
  }, [page]);
  if (page === 'version') return <WelcomeDialog open onClose={next} onDismissUntilNextVersion={() => {
    next();
    if (appMeta) void persistSettings({ ...settings, showWelcomeOnStartup: true, welcomeDismissedVersion: appMeta.version });
  }} />;
  return page === 'tools' ? <ToolsWelcome close={() => setPage(null)} /> : null;
}

// Five seconds of play followed by a half-second fade. Only visible time counts.
const cycle = 5500;
function ToolsWelcome({ close }: { close: () => void }) {
  const t = useT();
  const dialog = useRef<HTMLDialogElement>(null);
  const [seconds, setSeconds] = useState(() => preference() === 'seen' ? 0 : Math.ceil(cycle / 1000));
  const [error, setError] = useState(false);
  const locked = seconds > 0;
  useEffect(() => {
    const el = dialog.current!;
    el.showModal();
    return () => el.close();
  }, []);
  useEffect(() => {
    const el = dialog.current!;
    let remaining = cycle;
    let start = performance.now();
    let timer: number | undefined;
    const tick = () => {
      const now = performance.now();
      remaining -= now - start;
      start = now;
      if (remaining <= 0) {
        if (preference() !== 'never') remember('seen');
        setSeconds(0);
      } else {
        setSeconds(Math.ceil(remaining / 1000));
        timer = window.setTimeout(tick, remaining % 1000 || 1000);
      }
    };
    const visibility = () => {
      el.toggleAttribute('data-paused', document.hidden);
      if (!locked) return;
      if (document.hidden) {
        window.clearTimeout(timer);
        remaining -= performance.now() - start;
      } else {
        start = performance.now();
        tick();
      }
    };
    visibility();
    document.addEventListener('visibilitychange', visibility);
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener('visibilitychange', visibility);
    };
  }, [locked]);
  return createPortal(<dialog ref={dialog} className="enhancements-guide tools-welcome" aria-labelledby="tools-title"
    onCancel={e => { e.preventDefault(); close(); }}>
    <div className="enhancements-guide__body">
      <ToolsSky mobile={!!window.SanakaNative} duration={cycle} />
      <div>
        <h2 id="tools-title">{t('app.welcome.tools')}</h2>
        <p>{t(window.SanakaNative ? 'app.welcome.mobileFeatures' : 'app.welcome.features')}</p>
        <p className="tools-install">{t('app.welcome.install')}</p>
        {error && <p role="alert">{t('app.welcome.saveError')}</p>}
      </div>
    </div>
    <footer>
      <button className="tools-never" disabled={locked} onClick={() => {
        if (remember('never')) close(); else setError(true);
      }}>{t('app.welcome.never')}{locked && ` (${seconds}s)`}</button>
      <button className="button button--primary" onClick={close}>{t('app.welcome.close')}</button>
    </footer>
  </dialog>, document.body);
}
