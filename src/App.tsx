import { useEffect, useState } from 'react';
import { HashRouter, Navigate, Route, Routes, useLocation, useNavigate } from 'react-router-dom';
import { AboutDialog } from './components/AboutDialog';
import { AboutPage } from './components/AboutPage';
import { AppHeader } from './components/AppHeader';
import { UpdateReminder } from './components/UpdateReminder';
import { FullscreenTransition } from './components/FullscreenTransition';
import { usePresence } from './hooks/usePresence';
import { getElementTransitionOrigin } from './lib/fullscreenTransition';
import { machineRoute } from './lib/routes';
import { HomePage } from './pages/HomePage';
import { MachineBuilderPage } from './pages/MachineBuilderPage';
import { MachineConsolePage } from './pages/MachineConsolePage';
import { MachineDetailsPage } from './pages/MachineDetailsPage';
import { SettingsPage } from './pages/SettingsPage';
import { VncViewerPage } from './pages/VncViewerPage';
import { useAppStore } from './store/AppStore';
import { useT } from './hooks/useT';
import { useAccentColor } from './hooks/useAccentColor';
import { StartupWelcome } from './components/StartupWelcome';

const TrashIcon = ({ style }: { style?: React.CSSProperties }) => (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" style={style}>
    <polyline points="3 6 5 6 21 6" />
    <path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2" />
    <line x1="10" y1="11" x2="10" y2="17" />
    <line x1="14" y1="11" x2="14" y2="17" />
  </svg>
);

const AlertIcon = ({ style }: { style?: React.CSSProperties }) => (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" style={style}>
    <circle cx="12" cy="12" r="10" />
    <line x1="12" y1="8" x2="12" y2="12" />
    <line x1="12" y1="16" x2="12.01" y2="16" />
  </svg>
);

function ConsoleLayout() {
  return (
    <div className="app-shell app-shell--desktop app-shell--console">
      <div className="app-shell__window">
        <div className="app-dragbar app-dragbar--full" aria-hidden="true" />
        <main className="app-shell__content app-shell__content--console">
          <MachineConsolePage />
        </main>
      </div>
    </div>
  );
}

function VncViewerLayout() {
  return (
    <div className="app-shell app-shell--desktop app-shell--console">
      <div className="app-shell__window">
        <div className="app-dragbar app-dragbar--full" aria-hidden="true" />
        <main className="app-shell__content app-shell__content--console">
          <Routes>
            <Route path="/viewer/vnc/:sessionId" element={<VncViewerPage />} />
            <Route path="*" element={<Navigate to="/" replace />} />
          </Routes>
        </main>
      </div>
    </div>
  );
}

function MainLayout() {
  const navigate = useNavigate();
  const {
    ready,
    aboutOpen,
    setAboutOpen,
    openAboutDialog,
    openSakaByPath,
    deleteTarget,
    setDeleteTarget,
    deleteMachine,
    triggerTransition,
    updateReminder,
    dismissUpdateReminder,
    skipUpdateVersion,
    openUpdatePage
  } = useAppStore();
  const t = useT();
  useAccentColor();
  const deleteModal = usePresence(Boolean(deleteTarget));
  const [aboutPageOpen, setAboutPageOpen] = useState(false);
  const [logoClickPosition, setLogoClickPosition] = useState({ x: 0, y: 0 });

  useEffect(() => {
    const handleOpenSakaPath = async (path: string) => {
      const result = await openSakaByPath(path);
      if (!result) return;
      navigate(result.kind === 'machine' ? machineRoute(result.machineId, result.path) : '/machines/new');
    };

    void window.electronAPI.app.consumePendingSakaPaths().then((paths) => {
      paths.forEach((path) => {
        void handleOpenSakaPath(path);
      });
    });

    const disposeOpenSaka = window.electronAPI.app.onOpenSaka(async ({ path }) => {
      await handleOpenSakaPath(path);
    });
    const disposeAbout = window.electronAPI.app.onOpenAbout(() => openAboutDialog());
    const disposeSettings = window.electronAPI.app.onOpenSettings(() => navigate('/settings'));
    return () => {
      disposeOpenSaka();
      disposeAbout();
      disposeSettings();
    };
  }, [navigate, openAboutDialog, openSakaByPath, setAboutOpen]);

  const handleConfirmDelete = async (event: React.MouseEvent<HTMLButtonElement>) => {
    if (!deleteTarget) return;
    const path = deleteTarget.path;
    const origin = getElementTransitionOrigin(event.currentTarget);
    setDeleteTarget(null);
    triggerTransition('delete', async () => {
      await deleteMachine(path);
      navigate('/');
    }, origin);
  };

  const handleLogoClick = (position: { x: number; y: number }) => {
    setLogoClickPosition(position);
    setAboutPageOpen(true);
  };

  const handleAboutPageClose = () => {
    setAboutPageOpen(false);
  };

  if (!ready) {
    return <div className="page-loading">{t('common.loading')}</div>;
  }

  return (
    <>
      <div className="app-shell app-shell--desktop">
        <div className="app-shell__window">
          <div className="app-dragbar app-dragbar--sidebar" aria-hidden="true" />
          <div className="app-shell__surface">
            <AppHeader onLogoClick={handleLogoClick} />
            <main className="app-shell__content">
              <Routes>
                <Route path="/" element={<HomePage />} />
                <Route path="/machines/new" element={<MachineBuilderPage />} />
                <Route path="/machines/:machineId" element={<MachineDetailsPage />} />
                <Route path="/settings" element={<SettingsPage />} />
                <Route path="*" element={<Navigate to="/" replace />} />
              </Routes>
            </main>
          </div>
        </div>
      </div>
      <AboutPage isOpen={aboutPageOpen} onClose={handleAboutPageClose} clickPosition={logoClickPosition} />
      <AboutDialog open={aboutOpen} onClose={() => setAboutOpen(false)} />
      <StartupWelcome />
      <UpdateReminder
        reminder={updateReminder}
        onDismiss={dismissUpdateReminder}
        onSkip={skipUpdateVersion}
        onOpenPage={openUpdatePage}
      />
      {deleteModal.mounted && (
        <div className={deleteModal.visible ? 'modal-backdrop modal-backdrop--visible' : 'modal-backdrop'} role="presentation" onClick={() => setDeleteTarget(null)}>
          <div className={deleteModal.visible ? 'modal-card modal-card--visible' : 'modal-card'} role="dialog" aria-modal="true" aria-labelledby="delete-confirm-title" onClick={(event) => event.stopPropagation()}>
            <h2 id="delete-confirm-title" style={{ display: 'flex', alignItems: 'center', gap: '10px', color: 'var(--danger)', margin: '0 0 10px 0', fontSize: '1.25rem' }}>
              <TrashIcon style={{ width: '24px', height: '24px' }} />
              {t('details.deleteTitle')}
            </h2>
            <p className="muted" style={{ margin: '0 0 24px 0', fontSize: '0.88rem', lineHeight: '1.5' }}>
              {t('details.deleteConfirm')}
            </p>
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '10px' }}>
              <button className="button button--secondary" type="button" onClick={() => setDeleteTarget(null)}>
                {t('app.cancel')}
              </button>
              <button className="button button--danger" type="button" onClick={handleConfirmDelete}>
                {t('details.deleteMachine')}
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}

export function RoutedShell() {
  const location = useLocation();
  const isConsole = location.pathname.endsWith('/console');
  const isViewer = location.pathname.startsWith('/viewer/');
  const { startError, setStartError, transition } = useAppStore();
  const t = useT();
  const startErrorModal = usePresence(Boolean(startError));
  const activeStartError = startError;

  return (
    <>
      {isConsole ? <ConsoleLayout /> : isViewer ? <VncViewerLayout /> : <MainLayout />}
      {transition.active ? (
        <FullscreenTransition type={transition.type} origin={transition.origin} phase={transition.phase} />
      ) : null}
      {startErrorModal.mounted && (
        <div className={startErrorModal.visible ? 'modal-backdrop modal-backdrop--visible' : 'modal-backdrop'} role="presentation" onClick={() => setStartError(null)}>
          <div className={startErrorModal.visible ? 'modal-card modal-card--visible' : 'modal-card'} role="dialog" aria-modal="true" aria-labelledby="start-error-title" onClick={(event) => event.stopPropagation()}>
            <h2 id="start-error-title" style={{ display: 'flex', alignItems: 'center', gap: '10px', color: 'var(--danger)', margin: '0 0 10px 0', fontSize: '1.25rem' }}>
              <AlertIcon style={{ width: '24px', height: '24px' }} />
              {activeStartError?.title}
            </h2>
            <p className="muted" style={{ margin: '0 0 24px 0', fontSize: '0.88rem', lineHeight: '1.5' }}>
              {activeStartError?.description}
            </p>
            {activeStartError?.detail && (
              <div className="runtime-detail-card">
                <div className="runtime-detail-card__label">
                  QEMU / Runtime
                </div>
                <div className="runtime-detail-card__body">
                  {activeStartError?.detail}
                </div>
              </div>
            )}
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '10px' }}>
              <button className="button button--secondary" type="button" onClick={() => setStartError(null)}>
                {t('app.close')}
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}

function WindowsCaption() {
  const { settings } = useAppStore();
  const zh = /^zh/i.test(settings?.language || navigator.language);
  const [maximized, setMaximized] = useState(false);
  useEffect(() => window.sanakaLink?.onMaximized(setMaximized), []);
  const zoom = maximized ? (zh ? '还原' : 'Restore') : (zh ? '最大化' : 'Maximize');
  const buttons = [
    ['menu', zh ? '选项' : 'Options', 'M2 4h12M2 8h12M2 12h12'],
    ['minimize', zh ? '最小化' : 'Minimize', 'M2.5 8.5h11'],
    ['zoom', zoom, maximized ? 'M5.5 5.5v-3h8v8h-3M2.5 5.5h8v8h-8Z' : 'M3 3h10v10H3Z'],
    ['close', zh ? '关闭' : 'Close', 'M3 3l10 10M13 3L3 13']
  ];
  return <div className="win-caption">
    {buttons.map(([action, label, path]) => (
      <button type="button" key={action} className={'win-' + action} title={label} aria-label={label}
        onClick={() => window.sanakaLink?.caption(action)}>
        <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" aria-hidden="true">
          <path d={path} />
        </svg>
      </button>
    ))}
  </div>;
}

export function App() {
  return (
    <HashRouter>
      <RoutedShell />
      {window.sanakaLink?.windows && <WindowsCaption />}
    </HashRouter>
  );
}
