import { MobileMore } from '../components/RemotePanel';
import { useEffect, useMemo, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { MachineCard } from '../components/MachineCard';
import { useT } from '../hooks/useT';
import { checkMachinePaths, makeWorkspaceMachineItems, resolveWorkspaceSelection } from '../lib/machine';
import { isSameMachinePath } from '../lib/machinePath';
import { machineRoute } from '../lib/routes';
import { isWebMode } from '../lib/webMode';
import { useAppStore } from '../store/AppStore';
import type { WorkspaceMachineItem } from '../domain/schemas';
import { MachineDetailsPage } from './MachineDetailsPage';

export function HomePage() {
  const navigate = useNavigate();
  const create = () => navigate(window.SanakaNative || isWebMode() ? '/machines/new' : '/machines/new?wizard=start');
  const location = useLocation();
  const {
    draft,
    recents,
    openSakaDialog,
    openSakaByPath,
    createDraftFromDisk,
    getRuntimeStateForMachine,
    deleteMachine
  } = useAppStore();
  const t = useT();
  const baseItems = useMemo(
    () => makeWorkspaceMachineItems(recents, draft),
    [draft, recents]
  );
  const [checkedItems, setCheckedItems] = useState<WorkspaceMachineItem[]>([]);
  const [pathsChecked, setPathsChecked] = useState(false);
  const [openingPath, setOpeningPath] = useState<string | null>(null);
  const [failedPath, setFailedPath] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    setPathsChecked(false);
    void (async () => {
      const result = await checkMachinePaths(baseItems);
      if (!cancelled) {
        setCheckedItems(result);
        setPathsChecked(true);
      }
    })();
    return () => { cancelled = true; };
  }, [baseItems]);

  const workspace = useMemo(
    () => resolveWorkspaceSelection(checkedItems, location.pathname, location.search, draft),
    [checkedItems, location.pathname, location.search, draft]
  );

  const primaryMachine = workspace.primary;

  useEffect(() => {
    const targetPath = primaryMachine?.path;
    if (window.SanakaNative) return;
    if (!pathsChecked || !targetPath || primaryMachine.missing || isSameMachinePath(draft?.filePath, targetPath) || failedPath === targetPath || openingPath === targetPath) {
      return undefined;
    }

    setOpeningPath(targetPath);
    void openSakaByPath(targetPath).then((result) => {
      setOpeningPath((current) => (current === targetPath ? null : current));
      setFailedPath(result ? null : targetPath);
    });
    return undefined;
  }, [draft?.filePath, failedPath, openSakaByPath, openingPath, pathsChecked, primaryMachine]);

  useEffect(() => {
    if (failedPath && primaryMachine?.path !== failedPath) setFailedPath(null);
  }, [failedPath, primaryMachine?.path]);

  const handleOpenConfig = async () => {
    const result = await openSakaDialog();
    if (!result) return;
    navigate(result.kind === 'machine' ? machineRoute(result.machineId, result.path) : '/machines/new');
  };

  const handleImportDisk = async () => {
    const result = await createDraftFromDisk();
    if (!result) return;
    navigate('/machines/new');
  };

  const handleMachineClick = (item: WorkspaceMachineItem) => {
    if (item.missing) return;
    if (window.SanakaNative && item.path) {
      void openSakaByPath(item.path).then(result => {
        if (result) navigate(machineRoute(item.id, item.path));
      });
      return;
    }
    navigate(item.path ? machineRoute(item.id, item.path) : '/');
  };

  const handleDeleteMissing = async () => {
    if (!primaryMachine?.path) return;
    await deleteMachine(primaryMachine.path);
    navigate('/');
  };

  // 小屏幕：显示虚拟机列表
  const renderMachineList = () => (
    <div className="machine-list">
      <div className="machine-list__header">
        <h1 className="machine-list__title">{t('home.recentMachines')}</h1>
        <span className="machine-list__count">{workspace.items.length}</span>
        {window.SanakaNative && <MobileMore/>}
      </div>
      {workspace.items.length === 0 ? (
        <div className="machine-list__empty">
          <div className="home-empty-state__content">
            <strong>{t('home.emptyTitle')}</strong>
            <p>{t('home.emptyDescription')}</p>
            <div className="home-empty-state__actions">
              <button className="button button--primary" type="button" onClick={create}>
                {t('app.create')}
              </button>
              <button className="button button--secondary" type="button" onClick={handleOpenConfig}>
                {t('app.openTemplate')}
              </button>
            </div>
            <button className="button button--ghost button--inline" type="button" onClick={handleImportDisk}>
              {t('app.importDisk')}
            </button>
          </div>
        </div>
      ) : (
        <div className="machine-list__grid">
          {workspace.items.map((item) => (
            <MachineCard
              key={`${item.id}:${item.path ?? item.source}`}
              item={item}
              status={getRuntimeStateForMachine(item.id)?.status}
              onClick={() => handleMachineClick(item)}
            />
          ))}
        </div>
      )}
    </div>
  );

  const renderDesktopLayout = () => {
    if (primaryMachine && isSameMachinePath(draft?.filePath, primaryMachine.path)) {
      return <MachineDetailsPage />;
    }

    if (!pathsChecked) {
      return <div className="page-loading">{t('common.loading')}</div>;
    }

    if (!primaryMachine) {
      return (
        <div className="page page--home">
          <section className="home-empty-state" aria-label={t('home.emptyTitle')}>
            <div className="home-empty-state__content">
              <strong>{t('home.emptyTitle')}</strong>
              <p>{t('home.emptyDescription')}</p>
              <div className="home-empty-state__actions">
                <button className="button button--primary" type="button" onClick={create}>
                  {t('app.create')}
                </button>
                <button className="button button--secondary" type="button" onClick={handleOpenConfig}>
                  {t('app.openTemplate')}
                </button>
              </div>
              <button className="button button--ghost button--inline" type="button" onClick={handleImportDisk}>
                {t('app.importDisk')}
              </button>
            </div>
          </section>
        </div>
      );
    }

    if (primaryMachine.missing || failedPath === primaryMachine.path) {
      return (
        <div className="page page--home">
          <div className="machine-missing-state">
            <div className="machine-missing-state__icon">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                <circle cx="12" cy="12" r="10" />
                <line x1="15" y1="9" x2="9" y2="15" />
                <line x1="9" y1="9" x2="15" y2="15" />
              </svg>
            </div>
            <p className="machine-missing-state__text">{t('home.machineMissing')}</p>
            <button className="button button--danger" type="button" onClick={handleDeleteMissing}>
              {t('home.machineMissingDelete')}
            </button>
          </div>
        </div>
      );
    }

    return <div className="page-loading">{t('common.loading')}</div>;
  };

  if (window.SanakaNative) {
    return renderMachineList();
  }
  return (
    <>
      {/* 小屏幕：显示虚拟机列表 */}
      <div className="mobile-machine-list">
        {renderMachineList()}
      </div>
      <div className="desktop-layout">
        {renderDesktopLayout()}
      </div>
    </>
  );
}
