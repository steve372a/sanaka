import { useEffect, useRef, useState } from 'react';
import { android, native } from '../android/platform';
import { useAppStore } from '../store/AppStore';
import { OpticalDiscIcon } from './ConsoleIcons';
import { Sheet } from './LinkSheet';
import './optical.css';

type Drive = { slot:string; name:string };
type Action = 'list' | 'add' | 'mount' | 'eject' | 'remove';
export function OpticalPanel({id,close,pickWeb}: {id:string;close:()=>void;pickWeb?:(slot:string)=>void}) {
  const {settings} = useAppStore();
  const zh = settings.language === 'zh-CN';
  const text = (cn:string,en:string) => zh ? cn : en;
  const [drives,setDrives] = useState<Drive[]>([]);
  const [busy,setBusy] = useState(false);
  const [error,setError] = useState('');
  const lock = useRef(false);
  const list = useRef<HTMLDivElement>(null);
  async function run(op:Action,slot='cd0') {
    if (lock.current) return;
    if (op==='mount' && pickWeb) { pickWeb(slot);return; }
    lock.current=true;setBusy(true);setError('');
    try {
      let rows:Drive[];
      if (android) {
        const value=await native('optical',{id,op,slot});
        if (!value) return;
        rows=JSON.parse(value);
      } else {
        const isoPath=op==='mount' ? (await window.electronAPI.dialogs.pickIso())?.path : '';
        if (isoPath==null) return;
        const result=await window.electronAPI.runtime.changeMedia({machineId:id,op,slot,isoPath});
        if (!result.ok || !result.drives) throw new Error();
        rows=result.drives;
      }
      setDrives(rows.sort((a,b)=>Number(a.slot.replace(/\D/g,''))-Number(b.slot.replace(/\D/g,''))));
      if(op==='add')requestAnimationFrame(()=>list.current?.lastElementChild?.scrollIntoView({behavior:'smooth',block:'nearest'}));
    } catch(e) {
      setError(android && zh && e instanceof Error && e.message ? e.message : op==='add'
        ? text('无法添加光驱，请检查可用的 USB 接口。','Could not add the drive. Check available USB ports.')
        : text('操作未完成，请刷新后重试。','Could not complete this action. Refresh and try again.'));
    } finally { lock.current=false;setBusy(false); }
  }
  useEffect(()=>{void run('list');},[id]);
  return <Sheet close={close}>
    <div className="optical-panel" aria-busy={busy}>
      <header><OpticalDiscIcon/><h2>{text('高级光驱设置','Advanced optical drives')}</h2>
        <button aria-label={text('关闭','Close')} onClick={close}>×</button></header>
      <p>{text('新增的 USB 光驱仅在本次运行有效。保存或恢复快照前，请先移除它们。','Additional USB drives last until shutdown. Remove them before saving or restoring snapshots.')}</p>
      <div className="optical-rows" ref={list}>
        {drives.map(({slot,name})=><section key={slot}>
          <div className="optical-label"><OpticalDiscIcon/><div>
            <strong>{slot==='cd0'?text('主光驱','Primary drive'):`USB ${text('光驱','drive')} ${slot.slice(4)}`}</strong>
            <div title={name}>{name || text('未插入光盘','No disc')}</div>
          </div></div>
          <div className="optical-actions">
            <button disabled={busy} onClick={()=>void run('mount',slot)}>{name?text('换盘','Change'):text('选择镜像','Select image')}</button>
            {name && <button disabled={busy} onClick={()=>void run('eject',slot)}>{text('弹出','Eject')}</button>}
            {slot!=='cd0' && <button className="optical-remove" disabled={busy} onClick={()=>void run('remove',slot)}>{text('移除','Remove')}</button>}
          </div>
        </section>)}
      </div>
      {error && <p role="alert">{error}</p>}
      <footer><button disabled={busy} onClick={()=>void run('list')}>{text('刷新','Refresh')}</button>
        <button className="accent" disabled={busy} onClick={()=>void run('add')}>＋ {text('添加光驱','Add drive')}</button></footer>
    </div>
  </Sheet>;
}
