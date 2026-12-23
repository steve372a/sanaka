import { useEffect, useState } from 'react';
import { useAppStore } from '../store/AppStore';

export function WindowsCaption({ menu = true }: { menu?: boolean }) {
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
    {buttons.slice(menu ? 0 : 1).map(([action, label, path]) => (
      <button type="button" key={action} className={'win-' + action} title={label} aria-label={label}
        onClick={() => window.sanakaLink?.caption(action)}>
        <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" aria-hidden="true">
          <path d={path} />
        </svg>
      </button>
    ))}
  </div>;
}
