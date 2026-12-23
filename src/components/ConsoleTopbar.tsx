import type { ReactNode } from 'react';
import type { NoVncScaleMode } from './NoVncViewport';
import { ArrowLeftIcon, InfoCircleIcon, ScaleIcon } from './ConsoleIcons';
import { useT } from '../hooks/useT';

function statusDot(status: string | undefined) {
  if (status === 'running') return <span className="console-topbar__dot console-topbar__dot--running" />;
  if (status === 'starting' || status === 'stopping') return <span className="console-topbar__dot console-topbar__dot--intermediate" />;
  return <span className="console-topbar__dot" />;
}

function statusLabel(t: (key: string) => string, status: string | undefined) {
  if (status === 'running') return t('console.states.running');
  if (status === 'starting') return t('console.waitingConnection');
  if (status === 'stopping') return t('console.states.disconnected');
  return t('console.states.disconnected');
}

export function useScaleOptions() {
  const t = useT();
  const scaleOptions: Array<{ value: NoVncScaleMode; label: string }> = [
    { value: 'native', label: t('console.scaleNative') },
    { value: 'fit', label: t('console.scaleFit') },
    { value: 'stretch', label: t('console.scaleStretch') }
  ];

  return scaleOptions;
}

export function ConsoleTopbar({ machineTitle, status, message, isMobile, handleBack, showInfo, scaleMode, setScaleMode, children }: {
  machineTitle: string;
  status?: string;
  message?: string;
  isMobile?: boolean;
  handleBack: () => void;
  showInfo: () => void;
  scaleMode: NoVncScaleMode;
  setScaleMode: (mode: NoVncScaleMode) => void;
  children: ReactNode;
}) {
  const t = useT();
  const scaleOptions = useScaleOptions();
  return (
    <div className={`console-topbar ${isMobile ? 'console-topbar--mobile' : ''}`} role="toolbar" aria-label={t('console.title')}>
      <div className="console-topbar__left">
        <button
          className="console-topbar__btn"
          type="button"
          onClick={handleBack}
          title={t('app.back')}
          aria-label={t('app.back')}
        >
          <ArrowLeftIcon />
        </button>
        <span className="console-topbar__title" title={machineTitle}>
          {machineTitle}
        </span>
      </div>

      <div className="console-topbar__center">
        {statusDot(status)}
        <span className="console-topbar__status-label">
          {message || statusLabel(t, status)}
        </span>
      </div>

      <div className="console-topbar__right">
        {/* 桌面端显示缩放控制 */}
        {!isMobile && (
          <div className="console-scale-group" role="group" aria-label={t('console.zoom')}>
            <span className="console-scale-group__icon" aria-hidden="true">
              <ScaleIcon />
            </span>
            {scaleOptions.map((option) => (
              <button
                key={option.value}
                className={option.value === scaleMode ? 'console-scale-chip console-scale-chip--active' : 'console-scale-chip'}
                type="button"
                onClick={() => setScaleMode(option.value)}
                title={option.label}
                aria-label={option.label}
                aria-pressed={option.value === scaleMode ? 'true' : 'false'}
              >
                {option.label}
              </button>
            ))}
          </div>
        )}
        {/* 桌面端显示信息按钮 */}
        {!isMobile && (
          <button
            className="console-topbar__btn"
            type="button"
            onClick={showInfo}
            title={t('console.info')}
            aria-label={t('console.info')}
          >
            <InfoCircleIcon />
          </button>
        )}
        {children}
      </div>
    </div>
  );
}
