import { useEffect, useRef, type CSSProperties } from 'react';
import { createPortal } from 'react-dom';
import videoMemory from '../../runtime/videoMemory.json';
import { usePresence } from '../hooks/usePresence';
import { useT } from '../hooks/useT';
import { HardwareIcon } from './HardwareIcon';
import './bios-menu.css';
import '../styles/renderer.css';

export function VideoMemory({ value, change }: {
  value?: number; change: (size: number) => void;
}) {
  const t = useT();
  const { steps, defaultMb } = videoMemory;
  const size = value ?? defaultMb;
  const index = steps.indexOf(size);
  const last = steps.length - 1;
  return <div className="vram-control">
    <div className="vram-track">
      <input type="range" min={0} max={last} step={1} value={index} aria-label={t('builder.labels.vram')}
        aria-valuetext={`${size} MB`} style={{ '--fill': `${100 * index / last}%` } as CSSProperties}
        onChange={event => change(steps[event.currentTarget.valueAsNumber])} />
      <div aria-hidden="true"><span>{steps[0]} MB</span><span>{steps[last]} MB</span></div>
    </div>
    <output>{size} MB</output>
  </div>;
}

export function SwitchGpuDialog({ open, available, close, accept }: {
  open: boolean; available: boolean; close: () => void; accept: () => void;
}) {
  const t = useT();
  const ref = useRef<HTMLDialogElement>(null);
  const presence = usePresence(open);
  useEffect(() => {
    const dialog = ref.current;
    if (!dialog || !presence.mounted) return;
    dialog.showModal?.();
    const back = (event: Event) => {
      event.preventDefault();
      event.stopImmediatePropagation();
      dialog.dispatchEvent(new Event('cancel', { cancelable: true }));
    };
    window.addEventListener('android:back', back, true);
    return () => {
      dialog.close?.();
      window.removeEventListener('android:back', back, true);
    };
  }, [presence.mounted]);
  if (!presence.mounted) return null;
  return createPortal(<dialog ref={ref} className="bios-confirm gpu-confirm" data-visible={presence.visible}
    aria-labelledby="switch-gpu-title" aria-describedby="switch-gpu-description"
    onKeyDown={event => event.stopPropagation()}
    onCancel={event => { event.preventDefault(); close(); }}>
    <h2 id="switch-gpu-title"><HardwareIcon name="gpu" />{t('builder.labels.renderer')}</h2>
    <p id="switch-gpu-description">{t(available ? 'builder.labels.switchGpuPrompt' : 'builder.labels.vmvgaMissing')}</p>
    <div>
      <button type="button" className="button button--secondary" onClick={close}>{t(available ? 'app.cancel' : 'app.confirm')}</button>
      {available && <button type="button" className="button button--primary" disabled={!open} onClick={accept}>{t('builder.labels.switchGpu')}</button>}
    </div>
  </dialog>, document.body);
}
