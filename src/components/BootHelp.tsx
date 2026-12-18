import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useAppStore } from '../store/AppStore';
import { usePresence } from '../hooks/usePresence';
import './bios-menu.css';
import './boot-help.css';

import { explainBoot } from '../domain/bootHelp';
export { explainBoot };

export function BootHelp({ failure, onDialog }: { failure?: string; onDialog?: (open:boolean) => void }) {
  const { settings } = useAppStore();
  const zh = /^zh(?:[-_]|$)/i.test(settings.language);
  const [open,setOpen] = useState(false);
  const dialog = useRef<HTMLDialogElement>(null);
  const presence = usePresence(open && !!failure);
  const title = zh ? '虚拟机为什么没开机？' : 'Why didn’t the VM boot?';
  useEffect(() => { setOpen(false); }, [failure]);
  useEffect(() => {
    const el = dialog.current;
    if (!presence.mounted || !el) return;
    el.showModal?.(); onDialog?.(true);
    const back = (e: Event) => { e.preventDefault(); e.stopImmediatePropagation(); setOpen(false); };
    window.addEventListener('android:back',back,true);
    return () => { el.close?.(); onDialog?.(false); window.removeEventListener('android:back',back,true); };
  }, [presence.mounted, onDialog, failure]);
  if (!failure) return null;
  return <>
    <div className="boot-help" role="status">
      <svg viewBox="0 0 24 24" width="21" height="21" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round">
        <path d="M10.3 4a2 2 0 0 1 3.4 0l8 14A2 2 0 0 1 20 21H4a2 2 0 0 1-1.7-3Z"/><path d="M12 9v5m0 3v.1"/>
      </svg>
      <span>{title}</span>
      <button type="button" onClick={() => setOpen(true)}>{zh ? '寻找解决方案' : 'Find solutions'}</button>
    </div>
    {presence.mounted && createPortal(<dialog ref={dialog} className="bios-confirm boot-solution" data-visible={presence.visible}
      aria-labelledby="boot-title" onCancel={e=>{e.preventDefault();setOpen(false);}}>
      <h2 id="boot-title">{title}</h2>
      <p>{zh ? '虚拟机已通电，但没有找到可以启动的系统。只需检查你打算从中启动的设备。' : 'The VM is powered on but found no bootable system. Check the device you want to boot from.'}</p>
      {Array.from(new Set(failure)).map(code=>{
        const [device,reason] = explainBoot(code,zh);
        return <section key={code}><h3>{device}</h3><p>{reason}</p></section>;
      })}
      <p>{zh ? '检查完成后，重新启动虚拟机。按 F12 可以为本次启动选择设备。' : 'Restart the VM after making changes. Press F12 to choose a device for this boot.'}</p>
      <div><button className="button button--primary" type="button" onClick={()=>setOpen(false)}>{zh?'知道了':'Got it'}</button></div>
    </dialog>,document.body)}
  </>;
}
