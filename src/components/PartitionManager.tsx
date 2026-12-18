import { useEffect, useRef, useState } from 'react';
import { useT } from '../hooks/useT';
import './partition-manager.css';
import { DiskActivity, useDiskActivity } from './DiskActivity';

type Part = {number:number; start:number; size:number; format:string; label:string};
type Entry = {name:string; dir:boolean; size:number; modified:number};
type Image = {file:string; name:string; attached?:boolean; readonly?:boolean};
const keyOf=(file:string)=>/^(?:[a-z]:[\\/]|\\\\)/i.test(file)?file.replaceAll('\\','/').toLowerCase():file;
export type DiskResponse = {ok:boolean; error?:string; sectors?:number; table?:string; parts?:Part[]; files?:Entry[]};
const mib = 2048;
const size = (bytes:number) => {
  const i = Math.max(0,Math.min(4,Math.floor(Math.log2(bytes || 1)/10)));
  return `${Number((bytes/1024**i).toFixed(2))} ${['B','KiB','MiB','GiB','TiB'][i]}`;
};
export function segments(parts:Part[],sectors:number) {
  const all:Part[]=[];
  let end=0;
  const gap=(to:number)=>{if(to>end) all.push({number:-1,start:end,size:to-end,format:'',label:''});};
  for(const part of [...parts].sort((a,b)=>a.start-b.start)) {
    gap(part.start);all.push(part);end=Math.max(end,part.start+part.size);
  }
  gap(sectors);return all;
}

type Props={images:Image[]; busy:boolean; setBusy:(busy:boolean)=>void; onDeleted:(file:string)=>void};
export function PartitionManager({images,busy,setBusy,onDeleted}:Props){
  const t=useT();
  const zh=t('diskManager.title')==='镜像管理';
  const str=(cn:string,en:string)=>zh?cn:en;
  const [extra,setExtra]=useState<Image[]>([]);
  const activity=useDiskActivity();
  const [active,setActive]=useState('');
  const disks=[...images,...extra].filter((item,i,items)=>items.findIndex(other=>keyOf(other.file)===keyOf(item.file))===i);
  const disk=disks.find(d=>keyOf(d.file)===keyOf(active)) || disks[0];
  const direct=!!window.SanakaNative && disk?.file.startsWith('disk-ref-');
  const [layout,setLayout]=useState<DiskResponse>();
  const [selected,select]=useState<Part>();
  const [dir,setDir]=useState('');
  const [files,setFiles]=useState<Entry[]>();
  const [message,setMessage]=useState('');
  const [error,setError]=useState('');
  const [form,setForm]=useState('');
  const [name,setName]=useState('');
  const [table,setTable]=useState('dos');
  const [format,setFormat]=useState('ntfs');
  const [capacity,setCapacity]=useState(0);
  const [target,setTarget]=useState<Entry>();
  const confirmation=useRef<HTMLDialogElement>(null);
  useEffect(()=>{
    const dialog=confirmation.current;
    if(!form || !dialog)return;
    dialog.showModal?.();
    const back=(event:Event)=>{event.preventDefault();event.stopImmediatePropagation();setForm('');};
    window.addEventListener('android:back',back,true);
    return ()=>{dialog.close?.();window.removeEventListener('android:back',back,true);};
  },[form]);
  const sectors=layout?.sectors || 0;
  const parts=segments(layout?.parts || [],sectors);
  const free=selected?.number===-1;
  const start=selected && free? Math.max(mib,Math.ceil(selected.start/mib)*mib):selected?.start || 0;
  const end=parts.find(p=>p.number>=0 && p.start>(selected?.start ?? start))?.start ?? (sectors-((layout?.table || table)==='gpt'?33:0));
  const maxSize=Math.floor((end-start)/mib);
  const label=(p:Part)=>p.number<0?str('未分配','Unallocated'):`${p.label || str('分区','Partition')+' '+p.number} · ${p.format.toUpperCase() || str('未知','Unknown')}`;
  const actions:Record<string,string>={create:str('新建分区','New partition'),format:str('格式化','Format'),resize:str('调整大小','Resize'),delete:str('删除分区','Delete partition'),mkdir:str('新建文件夹','New folder'),rename:str('重命名','Rename'),remove:str('删除','Delete'),trash:str('删除镜像文件','Delete image file')};
  if(direct)actions.trash=str('移除引用','Remove link');
  const naming=form==='mkdir'||form==='rename';
  const errors:Record<string,string>={busy:str('请先关闭虚拟机再操作。','Shut down the VM first.'),snapshot:str('请先导出为无快照的独立镜像。','Use a standalone copy without snapshots.'),
    resize:str('此文件系统不支持直接调整大小。','Resizing is unavailable for this filesystem.'),unsupported:str('无法操作此格式。支持 NTFS、FAT 和 ext 系列文件系统。','Unsupported format. Use NTFS, FAT or ext.'),
    exists:str('目标文件已存在，请另选名称。','Choose a new file name.'),changed:str('磁盘已变化，请重新读取。','The disk changed. Refresh to continue.'),
    io:str('无法访问文件系统，请检查同名文件、磁盘状态或可用空间。','Check file names, filesystem health and free space.'),space:str('存储空间不足，无法创建工作副本。','Insufficient space for the working copy.'),
    tooMany:str('目录过大，无法完整列出。','This directory is too large to list.'),operation:str('操作未完成。请检查磁盘状态、可用空间及文件权限。','Operation failed. Check disk health, space and permissions.')};
  const call=async (op:string,params:Record<string,unknown>={})=>{
    const result=await window.electronAPI.disks.workspace!({file:disk.file,request:{op,part:selected?.number,path:dir,...params}});
    if(!result.ok)throw new Error(result.error || 'operation');
    return result;
  };
  const list=async (part:Part,path:string)=>{
    setDir(path);select(part);setFiles(undefined);
    if(part.number<0 || !part.format)return;
    activity.directory();
    const result=await call('list',{part:part.number,path});
    setFiles((result.files || []).sort((a,b)=>Number(b.dir)-Number(a.dir)||a.name.localeCompare(b.name)));
  };
  const run=async (op:string,params:Record<string,unknown>={},part=selected,path=dir)=>{
    if(!disk || busy)return;
    setBusy(true);setMessage('');setError('');setForm('');
    activity.begin(op);
    try{
      if(op==='list' && part){await list(part,path);return;}
      if(op==='inspect'){setLayout(undefined);select(undefined);setFiles(undefined);setDir('');}
      const result=await call(op,params);
      if(op==='trash'){
        setExtra(items=>items.filter(d=>d.file!==disk.file));onDeleted(disk.file);setActive('');setLayout(undefined);return;
      }
      if(result.parts){
        setLayout(result);setTable(result.table || 'dos');
        const next=result.parts.find(p=>op==='create'?p.start===params.start:p.number===part?.number) || result.parts[0];
        if(next)await list(next,'');else{select(segments([],result.sectors || 0)[0]);setFiles(undefined);setDir('');}
      }else if(part && ['mkdir','rename','remove','import'].includes(op))await list(part,path);
      if(op!=='inspect')setMessage(str('操作完成','Done'));
    }catch(e){
      const code=(e as Error).message,detail=code==='cancel'?'':errors[code]||errors.operation;
      activity.finish(code==='cancel'?'cancel':'failed',detail);setError(detail);
    }finally{activity.finish('complete');setBusy(false);}
  };
  useEffect(()=>{if(disk)void run('inspect');},[disk?.file]);
  const open=async()=>{
    try{
      const selected=await window.electronAPI.dialogs.pickDisk();if(!selected)return;
      const file=selected.path;
      setExtra(prev=>[...prev.filter(d=>d.file!==file),{file,name:file.split(/[/\\]/).pop()!}]);setActive(file);
    }catch{setError(errors.operation);}
  };
  const show=(op:string,file?:Entry)=>{setError('');setMessage('');setTarget(file);setName(op==='rename'?file!.name:'');setCapacity(free?maxSize:Math.floor((selected?.size || 0)/mib));setForm(op);};
  const write=!!disk&&!disk.readonly;
  return <section className="partitions" aria-busy={busy}>
    <fieldset disabled={busy}>
      <div className="partition-tools">
        <button type="button" onClick={open}>{str('单独打开镜像','Open standalone image')}</button>
        {disk&&<><select aria-label={str('选择镜像','Image')} value={disk.file} onChange={e=>setActive(e.target.value)}>{disks.map(d=><option key={d.file} value={d.file}>{d.name}</option>)}</select>
          <button type="button" onClick={()=>run('inspect')}>{str('刷新','Refresh')}</button>
          <button type="button" onClick={()=>run('exportImage')}>{str('导出镜像','Export image')}</button>
          {!disk.attached&&<button type="button" className="danger" onClick={()=>show('trash')}>{actions.trash}</button>}</>}
      </div>
      <small>{direct||(!disk&&window.SanakaNative)?str('单独打开不会挂载到虚拟机。外部镜像直接修改原文件，请先备份。','Standalone images stay detached. External images are edited in place. Back up first.'):str('单独打开的镜像不会添加到虚拟机。修改前会创建临时副本。','Standalone images stay detached. Edits use a temporary copy.')}</small>
      <DiskActivity activity={activity} zh={zh}/>
      {error&&<p role="alert" className="danger">{error}</p>}{message&&<p role="status">{message}</p>}
      {disk&&layout&&<>
        <div className="partition-caption"><strong draggable={!window.SanakaNative} onDragStart={e=>{e.preventDefault();void call('drag').catch(()=>setError(errors.operation));}}>{disk.name}</strong>
          <small>{layout.table && `${layout.table==='dos'?'MBR':layout.table.toUpperCase()} · `}{size(sectors*512)} {disk.readonly&&str('只读','Read only')}</small></div>
        <div className="partition-map">{parts.map((p,i)=><button type="button" key={i} style={{width:`${100*p.size/sectors}%`}} aria-label={`${label(p)} · ${size(p.size*512)}`} title={`${label(p)} · ${size(p.size*512)}`} data-free={p.number<0} aria-pressed={selected?.start===p.start && selected?.number===p.number} onClick={()=>run('list',{},p,'')}>
          {p.size/sectors>.08&&<><span>{label(p)}</span><span>{size(p.size*512)}</span></>}</button>)}</div>
        <div className="partition-body">
          <nav aria-label={str('分区树','Partitions')}>{parts.map((p,i)=><button type="button" key={i} aria-pressed={selected?.start===p.start && selected?.number===p.number} onClick={()=>run('list',{},p,'')}>
            {label(p)}<small>{size(p.size*512)}</small></button>)}</nav>
          <div className="partition-files">
            <div className="partition-tools">{selected&&write&&(free?<button type="button" disabled={maxSize<16} onClick={()=>show('create')}>{actions.create}</button>:<>
              {selected.number>0&&<button type="button" disabled={!/^(ntfs|ext[234])$/.test(selected.format)} onClick={()=>show('resize')}>{actions.resize}</button>}
              <button type="button" onClick={()=>show('format')}>{actions.format}</button>
              {selected.number>0&&<button type="button" className="danger" onClick={()=>show('delete')}>{actions.delete}</button>}
            </>)}</div>
            {files&&<><div className="partition-tools"><button type="button" disabled={!dir} onClick={()=>run('list',{},selected,dir.split('/').slice(0,-1).join('/'))}>↑ {str('上一级','Up')}</button>
              {write&&<><button type="button" onClick={()=>show('mkdir')}>{actions.mkdir}</button><button type="button" onClick={()=>run('import')}>{str('导入文件','Import file')}</button></>}</div>
              <div className="partition-path">/{dir}</div>
              {!files.length&&<small>{str('此文件夹为空','Empty folder')}</small>}
              <div className="partition-list">{files.map(f=><div key={f.name} title={new Date(f.modified*1000).toLocaleString()}>
                {f.dir?<button type="button" onClick={()=>run('list',{},selected,[dir,f.name].filter(Boolean).join('/'))}>▸ {f.name}</button>:<span>{f.name}</span>}
                <small>{!f.dir&&size(f.size)}</small>
                {!f.dir&&<button type="button" onClick={()=>run('export',{name:f.name,bytes:f.size})}>{str('导出','Export')}</button>}
                {write&&<button type="button" onClick={()=>show('rename',f)}>{actions.rename}</button>}
                {write&&<button type="button" className="danger" onClick={()=>show('remove',f)}>{actions.remove}</button>}
              </div>)}</div></>}
            {!files&&!busy&&<small>{free?str('选择未分配空间后可新建分区。','Select free space to create a partition.'):str('请选择可读取的分区。','Select a readable partition.')}</small>}
          </div>
        </div>
      </>}
      {form&&<dialog ref={confirmation} className="partition-confirm" aria-label={actions[form]} onCancel={e=>{e.preventDefault();setForm('');}}>
        <strong>{actions[form]} · {target?.name || (form==='trash'?disk.name:selected&&label(selected))}</strong>
        {naming&&<input autoFocus placeholder={str('名称','Name')} value={name} onChange={e=>setName(e.target.value)}/>}
        {form==='create'&&!layout?.table&&<select value={table} onChange={e=>{setTable(e.target.value);setCapacity(Math.floor((sectors-start-(e.target.value==='gpt'?33:0))/mib));}}><option value="dos">MBR</option><option value="gpt">GPT</option></select>}
        {['create','format'].includes(form)&&<select value={format} onChange={e=>setFormat(e.target.value)}><option value="ntfs">NTFS</option><option value="vfat">FAT</option><option value="ext4">ext4</option></select>}
        {['resize','create'].includes(form)&&<><label>{str('容量','Capacity')} (MiB) <input type="number" min={16} max={maxSize} value={capacity} onChange={e=>setCapacity(Number(e.target.value))}/></label>
          <input type="range" min={16} max={maxSize} value={capacity} onChange={e=>setCapacity(Number(e.target.value))}/><small>{str('调整后剩余','Remaining')} · {maxSize-capacity} MiB</small></>}
        {!naming&&<small className="danger">{direct&&form==='trash'?str('仅移除 Sanaka 中的引用，原文件会保留。','Only the link will be removed. The original file will be kept.'):str('修改将直接写入镜像。删除和格式化会清除所选内容，请确认已有备份。','Changes are permanent. Deletion and formatting erase the selection. Back up first.')}</small>}
        <div className="partition-tools"><button type="button" onClick={()=>setForm('')}>{str('取消','Cancel')}</button>
          <button type="button" disabled={naming?(!name.trim()||name.trim()===target?.name||/[/\\]|^\.{1,2}$/.test(name.trim())):['create','resize'].includes(form)&&(!Number.isInteger(capacity)||capacity<16||capacity>maxSize)} onClick={()=>run(form,{start,size:capacity*mib,format,table,name:target?.name||name.trim(),newName:name.trim()})}>{str('确认','Confirm')}</button></div>
      </dialog>}
    </fieldset>
  </section>;
}
