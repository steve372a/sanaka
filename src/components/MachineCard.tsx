import { StatusChip } from './Field';
import { useT } from '../hooks/useT';
import type { WorkspaceMachineItem } from '../domain/schemas';

function statusLabel(
  status: string | undefined,
  t: ReturnType<typeof useT>
): string {
  switch (status) {
    case 'starting':
      return t('common.states.starting');
    case 'running':
      return t('common.states.running');
    case 'stopping':
      return t('common.states.stopping');
    case 'stopped':
      return t('common.states.stopped');
    default:
      return t('common.notStarted');
  }
}

function statusTone(status: string | undefined): 'success' | undefined {
  if (status === 'running') return 'success';
  if (status === 'starting' || status === 'stopping') return undefined;
  return undefined;
}

// 虚拟机卡片组件
interface MachineCardProps {
  item: Pick<WorkspaceMachineItem, 'title' | 'templateLabel' | 'author' | 'missing'>;
  onClick: () => void;
  status?: string;
}

export function MachineCard({ item, onClick, status: machineStatus }: MachineCardProps) {
  const t = useT();
  const running = machineStatus === 'running' || machineStatus === 'starting';

  return (
    <button
      className={`machine-list-card ${item.missing ? 'machine-list-card--missing' : ''}`}
      type="button"
      onClick={onClick}
      disabled={item.missing}
    >
      <div className="machine-list-card__icon">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
          <path d="M12 2L2 7l10 5 10-5-10-5z" />
          <path d="M2 12l10 5 10-5" opacity="0.75" />
          <path d="M2 17l10 5 10-5" opacity="0.5" />
        </svg>
      </div>
      <div className="machine-list-card__content">
        <div className="machine-list-card__title">{item.title}</div>
        <div className="machine-list-card__subtitle">
          {item.templateLabel ?? t('common.machine')}
          {item.author && <span className="machine-list-card__author"> · {item.author}</span>}
        </div>
      </div>
      <div className="machine-list-card__status">
        <StatusChip tone={statusTone(machineStatus)}>
          {statusLabel(machineStatus, t)}
        </StatusChip>
      </div>
      {running && <div className="machine-list-card__indicator" />}
    </button>
  );
}

