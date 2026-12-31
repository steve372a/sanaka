import { useLayoutEffect, useRef, useState, type CSSProperties } from 'react';
import { createPortal } from 'react-dom';
import { sakaMachineSchema, type DiskInterface } from '../domain/schemas';
import { basename, diskPath, imageFormats, imageName, importedDisk, plannedDisk, validImage, type ImageDisk } from '../lib/imageDraft';
import type { WizardSettings } from '../lib/wizardMachine';
import { DiskImageManager } from './DiskImageManager';
import { MaterialSelect } from './MaterialSelect';
import { Glyph } from './WizardArt';

export const interfaces = {sata:'SATA', ide:'IDE', scsi:'SCSI', virtio:'VirtIO'};
export function BusSelect({arm, label, value, change}: {
  arm:boolean; label:string; value:DiskInterface; change:(value:DiskInterface)=>void;
}) {
  const keys = (Object.keys(interfaces) as DiskInterface[]).filter(key => !arm || key === 'scsi' || key === 'virtio');
  return <MaterialSelect wizard label={label} value={value} onChange={change} options={keys.map(key=>({value:key,label:interfaces[key]}))}/>;
}

type Translate = (zh:string, en:string)=>string;
export function diskSummary(d:ImageDisk, copy:boolean, t:Translate) {
  const size = d.pending_create;
  const mode = size ? `${size.size} ${size.unit} · ${d.image_options?.preallocate ? t('预分配','Preallocated') : t('动态','Dynamic')}`
    : copy ? t('独立副本','Independent copy') : d.storage_mode === 'managed' ? t('本地镜像','Local disk') : t('原始文件','Original file');
  return `${mode} · ${interfaces[d.interface]}`;
}

export function WizardStorage({s, t, patch, setBusy, error, manager, setManager, setEditing, reduce}: {
  s:WizardSettings; t:Translate; patch:(values:Partial<WizardSettings>)=>void; setBusy:(v:boolean)=>void;
  error:(v:string)=>void; manager:boolean; setManager:(v:boolean)=>void; setEditing:(v:boolean)=>void; reduce:boolean;
}) {
  const [expanded, expand] = useState('');
  const [draft, setDraft] = useState<ImageDisk>();
  const [name, setName] = useState('');
  const [drag, setDrag] = useState<number>();
  const [over, setOver] = useState<number>();
  const form = useRef<HTMLFormElement>(null);
  const add = useRef<HTMLButtonElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const origin = useRef<DOMRect>();
  const bus = t('磁盘接口','Disk interface');
  const disks = s.disks;
  const install = s.source === 'iso';
  const arm = s.arch === 'aarch64';
  const initial = draft && !disks.some(d => d.id === draft.id);
  const update = (items:ImageDisk[]) => {
    error('');
    patch({disks:items.map((d,i)=>({...d,boot:i===0})), copyIds:s.copyIds.filter(id=>items.some(d=>d.id===id))});
  };
  async function pick(iso:boolean, replace?:string) {
    setBusy(true);
    error('');
    try {
      const api = window.electronAPI;
      const file = await (iso ? api.dialogs.pickIso() : api.dialogs.pickDisk());
      if (!file?.path) return;
      if (iso) return patch({iso:file.path});
      if (disks.some(d=>d.path === file.path)) return error(t('这块硬盘已经挂载。','This disk is already attached.'));
      const format = (await api.disks.getInfo(file.path)).format;
      const target = disks.find(d=>d.id===replace);
      const disk = importedDisk(file.path, target?.interface ?? s.bus, !disks.length, format);
      update(target ? disks.map(d=>d===target?disk:d) : [...disks,disk]);
      expand(disk.id);
    } catch { error(t('无法读取镜像，请检查格式和访问权限。','Check the image format and permissions.')); }
    finally { setBusy(false); }
  }
  function move(from:number, to:number) {
    if (from===to || to<0 || to>=disks.length) return;
    const items = [...disks];
    items.splice(to,0,...items.splice(from,1));
    update(items);
  }
  function edit(d?:ImageDisk) {
    origin.current = (d ? list.current?.querySelector(`[data-disk="${disks.indexOf(d)}"]`) : add.current)?.getBoundingClientRect();
    let name = 'Data', n = 1;
    while (disks.some(item => imageName(item.path).toLowerCase() === name.toLowerCase())) name = `Data-${++n}`;
    error('');
    setName(d ? imageName(d.path) : name);
    setDraft(d ?? plannedDisk(name,20,s.bus,!disks.length));
    setEditing(true);
  }
  function finish(save:boolean) {
    if (!draft) return;
    if (save) {
      const next = {...draft, path:diskPath(name,draft.format!)};
      if (!validImage(name, draft.pending_create!.size) || !imageName(next.path)) return error(t('请填写有效的名称和容量。','Enter a valid name and size.'));
      if (disks.some(d=>d.id!==draft.id && basename(d.path).toLowerCase()===basename(next.path).toLowerCase()))
        return error(t('已存在同名镜像，请换个名称。','This name is already in use.'));
      update(initial ? [...disks,next] : disks.map(d=>d.id===draft.id ? next : d));
    }
    error('');
    origin.current = form.current?.getBoundingClientRect();
    expand(save ? draft.id : '');
    setDraft(undefined);
    setEditing(false);
  }
  useLayoutEffect(()=>{
    const target = draft ? form.current : list.current?.querySelector<HTMLElement>('.storage-card.open') ?? add.current;
    if (!target || (!origin.current && !expanded)) return;
    target.scrollIntoView({block:'nearest'});
    const before = origin.current;
    origin.current = undefined;
    if (!before || reduce || !target.animate) return;
    const after = target.getBoundingClientRect();
    const dx = before.left-after.left+(before.width-after.width)/2, dy = before.top-after.top+(before.height-after.height)/2;
    target.animate([{transform:`translate(${dx}px,${dy}px) scale(${Math.max(.68,before.width/after.width)},${Math.max(.56,before.height/after.height)})`,opacity:.1},
      {transform:'none',opacity:1}],{duration:330,easing:'cubic-bezier(.18,.85,.18,1)'});
  },[draft?.id,expanded,reduce]);

  if (draft && draft.pending_create) {
    const size = draft.pending_create;
    const format = draft.format!;
    const nameLabel = t('镜像名称','Image name'), capacity = t('容量','Size'), fmt = t('磁盘格式','Disk format');
    return <form className="storage-editor form" ref={form} onKeyDown={e=>{
      e.stopPropagation();
      if (e.key==='Escape') finish(false);
    }} onSubmit={e=>{e.preventDefault();finish(true);}}>
      <h2>{initial?t('创建镜像','Create disk'):t('硬盘设置','Disk settings')}</h2>
      <label className="row">{nameLabel}<input type="text" autoFocus maxLength={100} value={name} onChange={e=>setName(e.target.value)}/></label>
      <div className="row">{capacity}<div className="disk-size"><input type="number" aria-label={capacity} min={1} required value={size.size||''}
        onChange={e=>setDraft({...draft,pending_create:{...size,size:Number(e.target.value)}})}/>
        <MaterialSelect wizard label={t('单位','Unit')} options={[{value:'GB',label:'GB'},{value:'MB',label:'MB'}]} value={size.unit}
          onChange={unit=>setDraft({...draft,pending_create:{...size,unit}})}/></div></div>
      <div className="row">{fmt}<MaterialSelect wizard label={fmt} options={imageFormats} value={format}
        onChange={next=>setDraft({...draft,format:next})}/></div>
      <div className="row">{bus}<BusSelect arm={arm} label={bus} value={draft.interface} change={value=>setDraft({...draft,interface:value})}/></div>
      <label className="check"><input type="checkbox" checked={!!draft.image_options?.preallocate}
        onChange={e=>setDraft({...draft,image_options:{...draft.image_options!,preallocate:e.target.checked}})}/>{t('预分配全部磁盘空间','Preallocate full disk space')}</label>
      <div className="disk-actions"><button type="button" className="button ghost" onClick={()=>finish(false)}>{t('取消','Cancel')}</button>
        <button type="submit" className="button primary">{t('完成','Done')}</button></div>
    </form>;
  }

  return <div ref={list} className="form storage-list">
    {install && <div className="picker"><span className="art"><Glyph name="iso" size={23}/></span>
      <span><span className="clip" title={s.iso}>{s.iso ? basename(s.iso) : t('选择光盘镜像','Choose an ISO image')}</span>
        <small className="clip" title={s.iso}>{s.iso || t('从 ISO 安装操作系统','Install from an ISO')}</small></span>
      <button onClick={()=>pick(true)}>{s.iso?t('更换','Replace'):t('浏览本地','Browse')}</button>
      {s.iso && <button className="icon" aria-label={t('移除光盘','Remove disc')} onClick={()=>patch({iso:''})}><Glyph name="close" size={15}/></button>}
    </div>}
    <div className="disk-heading"><strong>{t('虚拟硬盘','Virtual disks')}</strong>
      {disks.length>1 && <small>{t('拖动调整硬盘启动顺序','Drag to reorder disks')}</small>}</div>
    {disks.map((d,i)=>{
      const open = expanded===d.id, copy = s.copyIds.includes(d.id), external = d.storage_mode==='external';
      return <div key={d.id} data-disk={i} className={`storage-card${open?' open':''}${over===i?' drop':''}`}
        onDragOver={e=>{if(drag!==undefined){e.preventDefault();setOver(i);}}}
        onDrop={e=>{e.preventDefault();if(drag!==undefined)move(drag,i);setDrag(undefined);setOver(undefined);}}>
        <div className="disk-head">
          {disks.length>1 && <span className="disk-grip" draggable onDragStart={e=>{e.dataTransfer.setData('text/plain',String(i));setDrag(i);}}
            onDragEnd={()=>{setDrag(undefined);setOver(undefined);}}><Glyph name="grip"/></span>}
          <button className="disk-main" aria-expanded={open} onClick={()=>expand(open?'':d.id)}>
            <span className="art"><Glyph name="disk" size={23}/></span>
            <span><span className="clip" title={d.path}>{basename(d.path)}</span>
              <small className="clip">{i===0 && disks.length>1 && t('首选 · ','First · ')}{diskSummary(d,copy,t)}</small></span>
            <Glyph name="down" size={16}/></button>
          <button className="icon" aria-label={`${t('移除硬盘','Detach')} ${basename(d.path)}`} onClick={()=>update(disks.filter(item=>item!==d))}><Glyph name="close" size={16}/></button>
        </div>
        {open && <div className="disk-details form">
          {d.pending_create?.unit==='GB' && d.pending_create.size<=256 && <label className="slide">
            {t('硬盘容量','Disk size')}<output>{d.pending_create.size} GB</output>
            <input type="range" min={1} max={256} value={d.pending_create.size}
              style={{'--fill':`${(d.pending_create.size-1)*100/255}%`} as CSSProperties}
              onChange={e=>update(disks.map(item=>item===d?{...d,pending_create:{size:e.target.valueAsNumber,unit:'GB'}}:item))}/>
          </label>}
          {external && <><small className="clip" title={d.path}>{d.path}</small>
            <label className="check"><input type="checkbox" checked={copy} onChange={e=>patch({copyIds:e.target.checked?[...s.copyIds,d.id]:s.copyIds.filter(id=>id!==d.id)})}/>
              {t('创建独立副本','Create an independent copy')}</label>
            <small>{copy?t('创建时会生成独立的 QCOW2 副本，原始磁盘不变。','A standalone QCOW2 copy will be created. The original stays unchanged.')
              :t('直接使用原始磁盘，虚拟机中的修改会写回原文件。','Changes in the machine will be written to the original disk.')}</small></>}
          <div className="row">{bus}<BusSelect arm={arm} label={bus} value={d.interface} change={value=>update(disks.map(item=>item===d?{...d,interface:value}:item))}/></div>
          <div className="disk-actions">
            {disks.length>1 && <><button className="icon" disabled={!i} aria-label={t('上移','Move up')} onClick={()=>move(i,i-1)}><Glyph name="up"/></button>
              <button className="icon" disabled={i===disks.length-1} aria-label={t('下移','Move down')} onClick={()=>move(i,i+1)}><Glyph name="down"/></button></>}
            {external && <button className="button" onClick={()=>pick(false,d.id)}>{t('更换镜像','Replace image')}</button>}
            {d.pending_create && <button className="button" onClick={()=>edit(d)}><Glyph name="edit" size={15}/>{t('容量与格式','Size and format')}</button>}
          </div>
        </div>}
      </div>;
    })}
    <div className="storage-add">
      <button className="button" onClick={()=>pick(false)}><Glyph name="folder"/>{t('导入镜像','Import disk')}</button>
      <button ref={add} className="button" onClick={()=>edit()}><Glyph name="plus"/>{t('创建镜像','Create disk')}</button>
    </div>
    <button className="link" onClick={()=>setManager(true)}><Glyph name="tune" size={16}/>{t('高级镜像管理','Advanced image manager')}<Glyph name="next" size={15}/></button>
    {createPortal(<DiskImageManager key={s.machineId} isOpen={manager} machineId={s.machineId} defaultInterface={s.bus}
      existingDisks={disks} onClose={()=>setManager(false)} onDisksChange={items=>update(sakaMachineSchema.shape.disks.parse(items))}/>,document.body)}
  </div>;
}
