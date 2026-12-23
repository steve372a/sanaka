import { LiveStats, LiveStatsToggle } from '../components/LiveStats';
import { OpticalPanel } from '../components/OpticalPanel';
import { SharePanel } from '../components/SharePanel';
import { UsbPanel } from '../components/usb/UsbPanel';
import { BootHelp } from '../components/BootHelp';
import { BiosChoices, BiosConfirm, type FirmwareKey } from '../components/BiosMenu';
import { link, Sheet } from '../components/LinkSheet';
import { CoreAllocation } from './CoreAllocation';
import { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { ArrowLeftIcon, InfoCircleIcon, KeyboardIcon, MouseIcon, PenDrawIcon, MoreIcon, OpticalDiscIcon, PowerIcon, ResetIcon, ScaleIcon } from '../components/ConsoleIcons';
import { useAppStore } from '../store/AppStore';
import type { SakaMachine } from '../domain/schemas';
import { machineRoute } from '../lib/routes';
import { getElementTransitionOrigin, type FullscreenTransitionOrigin } from '../lib/fullscreenTransition';
import { mobileSettings, native, notice, scaleNames, storedObject } from './platform';
import { MaterialSelectField } from '../components/MaterialSelect';
import { parseSakaContent } from '../lib/saka';
import { Snapshots } from '../components/Snapshots';
import { useT } from '../hooks/useT';
import { createPortal } from 'react-dom';

export function AndroidDefaults({section}: {section: 'runtime' | 'displayAudio'}) {
  const [prefs, setPrefs] = useState(mobileSettings);
  function change(values: Partial<typeof prefs>) {
    const next = { ...prefs, ...values, templateDefaults: true };
    if (window.SanakaNative!.write('preferences', JSON.stringify(next))) setPrefs(next);
    else notice('设置保存失败');
  }
  const choices = (numbers: number[], unit: string) => numbers.map(n => ({value: String(n),label:n ? `${n} ${unit}` : '跟随系统模板'}));
  return <div className="android-defaults">{section === 'runtime' ? <>
    <MaterialSelectField label="CPU 核心数" value={String(prefs.cores)} options={choices([0,1,2,3,4,6,8,12,16],'核')} onChange={v=>change({cores:Number(v)})} />
    <MaterialSelectField label="内存" value={String(prefs.ram)} options={choices([0,64,128,256,512,1024,1536,2048,3072,4096,6144,8192,12288,16384],'MiB')} onChange={v=>change({ram:Number(v)})} />
    <MaterialSelectField label="加速方式" value={prefs.accel} options={[{value:'',label:'跟随系统模板'},{value:'mttcg',label:'MTTCG（多线程）'},{value:'tcg',label:'TCG（单线程）'}]} onChange={accel=>change({accel})} />
    <MaterialSelectField label="优先启动" value={prefs.boot} options={[{value:'',label:'跟随系统模板'},{value:'disk',label:'硬盘'},{value:'cdrom',label:'光盘'}]} onChange={boot=>change({boot})} />
  </> : <>
    <MaterialSelectField label="默认缩放" value={String(prefs.mode)} options={scaleNames.map((label,i)=>({label,value:String(i)}))} onChange={v=>change({mode:Number(v)})} />
    <label className={'settings-motion-option'+(prefs.keepAwake?' settings-motion-option--enabled':'')}><span className="settings-motion-option__copy"><strong>控制台保持屏幕常亮</strong></span>
      <input className="settings-motion-option__input" type="checkbox" checked={prefs.keepAwake} onChange={e=>change({keepAwake:e.target.checked})}/>
      <span className="settings-motion-option__toggle"><span className="settings-motion-option__thumb" /></span>
    </label>
  </>}</div>;
}

export function AndroidTrash() {
  const {openSakaByPath} = useAppStore();
  const navigate = useNavigate();
  const storage = window.SanakaNative!;
  const trash: Record<string,string> = storedObject('trash');
  function trashTitle(content: string) {
    try { return parseSakaContent(content).title; } catch { return '无法读取虚拟机信息'; }
  }
  const restore = async (path:string) => {
    if (!storage.write(path, trash[path])) { notice('存储空间不足'); return; }
    const machine = await openSakaByPath(path);
    if (!machine) { notice('恢复失败'); return; }
    delete trash[path];
    storage.write('trash', JSON.stringify(trash));
    navigate(machineRoute(machine.machineId,path));
  };
  return Object.keys(trash).length ? <section><h2 className="details-section-title">回收站</h2>
    {Object.entries(trash).map(([path,content]) => <div className="details-danger-card" key={path}>
      <strong>{trashTitle(content)}</strong>
      <button className="button button--secondary" onClick={() => void restore(path)}>恢复</button>
    </div>)}
  </section> : null;
}

function useEvent(name: string, handler: (value: string, event: Event) => void) {
  useEffect(() => {
    const listener = (event: Event) => handler((event as CustomEvent).detail, event);
    window.addEventListener(`android:${name}`, listener);
    return () => window.removeEventListener(`android:${name}`, listener);
  }, [name, handler]);
}

export function AndroidProgress() {
  const [progress, setProgress] = useState('');
  useEvent('progress', setProgress);
  useEvent('back', (_, e) => { if (progress) e.preventDefault(); });
  return progress ? <div className="modal-backdrop modal-backdrop--visible"><div className="modal-card modal-card--visible" role="status">{progress}<progress /></div></div> : null;
}

export function AndroidActions({machine, chooseBoot, close, confirm}: {
  machine:SakaMachine; chooseBoot:boolean; close:()=>void; confirm:(origin:FullscreenTransitionOrigin)=>void;
}) {
  if (machine.disks.length) return <div className="android-actions">
    {machine.disks.map(disk => <button key={disk.id} className="button button--secondary" onClick={() => void native('export', {id:machine.id, disk:disk.path}).catch(notice)}>
      {machine.disks.length === 1 ? '导出系统盘' : `导出 ${disk.path.split('/').pop()}`}
    </button>)}
  </div>;
  if (!chooseBoot) return null;
  return createPortal(<div className="modal-backdrop modal-backdrop--visible" onClick={close}>
    <div className="modal-card modal-card--visible android-sheet" role="alertdialog" aria-labelledby="empty-boot" onClick={e=>e.stopPropagation()}>
      <h2 id="empty-boot">当前没有任何硬盘或启动盘，仍要开机吗？</h2>
      <div className="android-actions">
        <button className="button button--secondary" onClick={close}>取消</button>
        <button className="button button--primary" onClick={e=>confirm(getElementTransitionOrigin(e.currentTarget))}>仍要开机</button>
      </div>
    </div></div>,document.body);
}

const modifierKeys: [string,number][] = [['Ctrl',0xffe3],['Alt',0xffe9],['Shift',0xffe1],['Win',0xffeb]];
const specialKeys: [string,number][] = [
  ['Esc',0xff1b],['Tab',0xff09],['Del',0xffff],['Enter',0xff0d],['⌫',0xff08],
  ['←',0xff51],['↑',0xff52],['↓',0xff54],['→',0xff53],['Home',0xff50],['End',0xff57],['PgUp',0xff55],['PgDn',0xff56],
  ...Array.from({length:12},(_,i):[string,number]=>[`F${i+1}`,0xffbe+i]),
];

type RemoteConsole = {
  bootFailure?: string;
  biosMenu?: boolean;
  consoleActions?: boolean;
  id: string;
  title: string;
  leave: (error?: string) => void;
  power: (action: 'stop' | 'force' | 'reset') => Promise<void>;
};
export function AndroidConsole({ remote }: { remote?: RemoteConsole }) {
  const t = useT();
  const [sharing,setSharing]=useState(false);
  const [usbOpen,setUsbOpen]=useState(false);
  const [liveStats, setLiveStats] = useState(false);
  const [performanceOpen,setPerformanceOpen]=useState(false);
  const [snapshots, setSnapshots] = useState(false);
  const [optical,setOptical]=useState(false);
  const {draft, transition, settings} = useAppStore();
  const id = remote?.id ?? draft?.machine.id;
  const isRemote = !!remote;
  const [bootDialog, setBootDialog] = useState(false);
  const [localFailure,setLocalFailure] = useState('');
  const failure = remote ? remote.bootFailure : localFailure;
  const readFailure = () => setLocalFailure(window.SanakaNative?.read(`bootFailure-${id}`) || '');
  useEvent('bootFailure', value => { if (!isRemote && value===id) readFailure(); });
  useEffect(() => { if (!isRemote) readFailure(); }, [id,isRemote]);
  const navigate = useNavigate();
  const ref = useRef<HTMLDivElement>(null);
  const [menu, show] = useState('');
  const [biosTarget,setBiosTarget]=useState<FirmwareKey|null>(null);
  // The IME can make a portrait viewport wider than its remaining height.
  const [wide, setWide] = useState(()=>screen.width>screen.height);
  const [expanded, setExpanded] = useState(false);
  const [collapsed, setCollapsed] = useState(false);
  const [ime, setIme] = useState(false);
  const handle = useRef<HTMLDivElement>(null);
  const row = useRef<HTMLDivElement>(null);
  useEffect(()=>{
    const node=row.current!;
    const observer=new ResizeObserver(([entry])=>{
      const width=entry.contentRect.width;
      if(width)node.style.setProperty('--slots',String(Math.max(1,Math.floor((width+4)/49))));
    });
    observer.observe(node);
    return ()=>observer.disconnect();
  },[]);
  const tools = !wide || expanded || !!menu || !!failure;
  const folded = wide ? !tools && !ime : collapsed;
  useEvent('ime', value => {
    setIme(value==='open');
    if(value==='open'){setExpanded(false);setCollapsed(false);}
  });
  useEffect(()=>{
    const rotate=()=>setWide(screen.width>screen.height);
    window.addEventListener('resize',rotate);
    return ()=>window.removeEventListener('resize',rotate);
  },[]);
  useEffect(()=>{
    setExpanded(false);
    show('');
  },[wide]);
  useEffect(()=>{
    if(folded)void native('clearModifiers',{id,remote:isRemote}).catch(()=>{});
  },[folded,id,isRemote]);
  const [modifiers, setModifiers] = useState<number[]>([]);
  const swipe = useRef({x:0,y:0});
  useEvent('modifiers', value => setModifiers(JSON.parse(value)));
  const [defaults] = useState(mobileSettings);
  const [inputMode, setInputMode] = useState(() => window.SanakaNative?.read('inputMode') === 'touch' ? 'touch' : 'mouse');
  const [reserveGap,setReserveGap]=useState(()=>window.SanakaNative?.read('landscapeGap')==='1');
  const [cursorStyle,setCursorStyle]=useState(()=>{
    const value=window.SanakaNative?.read('cursorStyle');
    return value==='dot'||value==='none'?value:'arrow';
  });
  const edgeToEdgeGuest=wide && folded && !reserveGap;
  const [mode, setMode] = useState(defaults.mode);
  const [zoom, setZoom] = useState('');
  const [display, setDisplay] = useState('正在连接…');
  const [message, setMessage] = useState('');
  const back = () => remote ? remote.leave() : navigate(id ? machineRoute(id,draft?.filePath) : '/', { replace:true });
  const names = scaleNames;
  useEvent('zoom', setZoom);
  useEvent('hint', setMessage);
  useEvent('display', setDisplay);
  useEvent('remoteEnded', reason => remote?.leave(reason));
  useEvent('runtime', value => {
    if (!value || isRemote) return;
    back();
    if (value.startsWith('启动失败')) setTimeout(() => notice('启动失败，请检查镜像和 CPU 设置。'), 150);
  });
  useEvent('back', (_, e) => {e.preventDefault(); if (sharing || optical || snapshots || performanceOpen) return; if (menu) show(''); else back();});
  useEffect(() => {
    if (!message) return;
    const timer = setTimeout(() => setMessage(''), 2300);
    return () => clearTimeout(timer);
  }, [message]);
  useEffect(() => {
    const node = ref.current!;
    const place = () => {
      const {x,y,width,height} = node.getBoundingClientRect();
      const r=handle.current?.getBoundingClientRect();
      const overlay=r?[r.left-x,r.top-y,r.right-x,r.bottom-y]:undefined;
      if (!width || !height) return;
      void native('viewport', { overlay, id, remote:isRemote, inputMode, cursorStyle, edgeToEdgeGuest, x, y, w:width, h:height, screen:innerWidth, mode, keepAwake:defaults.keepAwake,
        hidden:!isRemote && transition.active, menu:!!menu || !!biosTarget || sharing || optical || usbOpen || snapshots || performanceOpen || bootDialog }).catch(()=>setMessage('无法显示控制台'));
    };
    const observer = new ResizeObserver(place);
    if(handle.current)observer.observe(handle.current);
    observer.observe(node); window.addEventListener('resize', place); place();
    return () => { observer.disconnect(); window.removeEventListener('resize',place); };
  }, [menu, biosTarget, sharing, optical, usbOpen, snapshots, performanceOpen, bootDialog, failure, transition.active, id, defaults, tools, wide, ime, inputMode, isRemote, cursorStyle, edgeToEdgeGuest, mode]);
  useEffect(() => {
    document.documentElement.classList.add('android-view');
    if(isRemote)document.documentElement.classList.add('android-remote');
    return () => { document.documentElement.classList.remove('android-view','android-remote'); void native('detach'); };
  }, [isRemote]);
  const action = async (name:string, args:Record<string,unknown> = {}) => {
    try {
      if(remote && (name==='reset'||name==='shutdown'||name==='force')) {
        await remote.power(name==='shutdown'?'stop':name);
      } else if (remote && name==='tools') await link('tools',{id,os:args.os});
      else if (!remote && (name==='changeDisc'||name==='ejectDisc')) {
        show('');
        const result=await native(name,{id});
        if(result)setMessage(name==='ejectDisc'?'已弹出光盘':`已挂载 ${result.split('/').pop()}`);
      } else await native(name, {id, remote:isRemote, ...args});
      show('');
      if (name === 'shutdown') setMessage('已发送关机请求');
      if (name === 'tools') setMessage(args.os==='linux'?'已请求挂载 Linux 增强光盘':'请在 Windows 中打开增强光盘，运行 setup.exe');
      if (name === 'scale') { setMode(Number(args.mode)); setZoom(''); }
    } catch (error) { setMessage((error as Error).message); }
  };
  const toggle = (name:string) => show(menu === name ? '' : name);
  const tool = (name:string, Icon:typeof ScaleIcon) => (
    <button className="console-topbar__btn" aria-label={name} aria-haspopup="menu" aria-expanded={menu===name}
      onClick={() => toggle(name)}><Icon /></button>
  );
  const item = (label:string, run:()=>void, danger=false) => (
    <button className="console-dropdown__item" role="menuitem" data-danger={danger} onClick={run}>{label}</button>
  );
  const fold = (value:boolean) => {
    if(wide){
      setExpanded(!value);
      if(value && ime)void action('keyboard');
    }else setCollapsed(value);
  };
  const key = ([label,sym]:[string,number], modifier:boolean) => <button key={sym} tabIndex={folded?-1:0}
    aria-pressed={modifier?modifiers.includes(sym):undefined} onClick={()=>void action('shortcut',{sym})}>{label}</button>;
  const keyboard = <button aria-label={ime?'关闭键盘':'键盘'} aria-pressed={ime} onClick={()=>void action('keyboard')}><KeyboardIcon /></button>;
  const arrow = <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" strokeWidth="2"><path d="m6 9 6 6 6-6"/></svg>;
  return <div className="page page--console android-console" data-folded={folded} data-wide={wide} data-tools={tools}>
    <BiosConfirm target={biosTarget} close={()=>setBiosTarget(null)} restart={key=>remote?link('bios',{id,key}):native('bootMenu',{id,key})}/>
    {optical && !remote && id && <OpticalPanel key={id} id={id} close={()=>setOptical(false)}/>}
    {sharing && id && <SharePanel remote={isRemote} id={id} close={()=>setSharing(false)}/>}
    {!remote && id && <UsbPanel key={id} id={id} title={draft?.machine.title||id} open={usbOpen} setOpen={setUsbOpen}/>}
    {performanceOpen && !remote && id && <Sheet close={()=>setPerformanceOpen(false)}>
      <CoreAllocation id={id} close={()=>setPerformanceOpen(false)} />
    </Sheet>}
    {snapshots && id && <Snapshots key={id} machineId={id} close={() => setSnapshots(false)}
      request={remote ? ({operation,tag})=>link('snapshot',{id,operation,tag}) : undefined} />}
    <div ref={ref} className="console-viewport">
      <LiveStats open={liveStats} remoteId={remote?.id}/>
    </div>
    <BootHelp failure={failure} onDialog={setBootDialog}/>
    {menu && <div className="android-dismiss" onClick={()=>show('')} />}
    {wide && !tools && !ime && <div ref={handle} className="android-console-handle">
      <button aria-label="展开工具栏" onClick={()=>setExpanded(true)}>
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeLinecap="round" strokeWidth="2"><path d="M5 6h14M5 12h14M5 18h14"/></svg>
      </button>
      {keyboard}
    </div>}
    <div className="console-topbar" aria-hidden={!tools} role="toolbar" aria-label="虚拟机控制台">
      <button className="console-topbar__btn" aria-label="返回" onClick={back}><ArrowLeftIcon /></button>
      {tool('缩放',ScaleIcon)}
      <div className="android-title" onClick={()=>show('')}>
        <span className="console-topbar__dot console-topbar__dot--running"/>
        <span className="console-topbar__title">{remote?.title ?? draft?.machine.title}</span>
        {zoom && <small>{zoom}</small>}
      </div>
      {wide && !failure && <button className="console-topbar__btn android-hide-tools" aria-label="收起工具栏" onClick={()=>{show('');setExpanded(false);}}>{arrow}</button>}
      {tool('更多',MoreIcon)}
      {!isRemote && tool('光盘',OpticalDiscIcon)}
      {tool('重启',ResetIcon)}
      <button className="console-topbar__btn console-topbar__btn--danger" aria-label="电源" aria-expanded={menu==='电源'} onClick={()=>toggle('电源')}><PowerIcon /></button>
      {menu && <div key={menu} className="console-dropdown__menu android-popover" role="menu" aria-label={menu} data-menu={menu}>
        {menu==='缩放' && names.map((name,i) => <button key={name} className="console-dropdown__item" role="menuitemradio"
          aria-checked={!zoom && mode===i} onClick={()=>void action('scale',{mode:i})}>
          {name}{!zoom && mode===i && <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="m4 12 5 5L20 6"/></svg>}
        </button>)}
        {!isRemote && menu==='光盘' && <>
          {item('选择光盘镜像…',()=>void action('changeDisc'))}
          {item('弹出光盘',()=>void action('ejectDisc'))}
          {item(settings.language==='zh-CN'?'高级光驱设置':'Advanced optical drives',()=>{show('');setOptical(true);})}
          {item('安装 Sanaka 增强功能程序',()=>show('增强工具'))}
          <div className="android-menu-info">仅本次运行有效，重启虚拟机可从新光盘引导。</div>
        </>}
        {menu==='更多' && <>
          <div className="android-menu-info"><InfoCircleIcon /><span>{display} · {zoom || names[mode]}</span></div>
          <button className="console-dropdown__item" role="menuitem" aria-haspopup="menu" onClick={()=>show('视图设置')}>视图设置<span aria-hidden="true">›</span></button>
          <LiveStatsToggle checked={liveStats} toggle={()=>{show('');setLiveStats(v=>!v);}}/>
          {!remote && id && item('虚拟机性能设置',()=>{show('');setPerformanceOpen(true);})}
          {!remote && id && item('USB 设备',()=>{show('');setUsbOpen(true);})}
          <div className="android-input-label">输入模式</div>
          {([['touch','指绘模式',PenDrawIcon],['mouse','鼠标模式',MouseIcon]] as const).map(([value,label,Icon]) =>
            <button key={value} className="console-dropdown__item android-input" role="menuitemradio" aria-checked={value===inputMode}
              onClick={()=>{setInputMode(value);show('');if(!window.SanakaNative?.write('inputMode',value))setMessage('输入模式仅在本次生效');}}>
              <Icon />{label}{value===inputMode && <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="m5 12 4 4 10-10"/></svg>}
            </button>)}
          <div className="android-menu-info">单指双击打开 · 双指轻点右键</div>
          {(remote ? remote.biosMenu : id && window.SanakaNative?.read('biosMenu')===id) &&
            <button className="console-dropdown__item" role="menuitem" aria-haspopup="menu" onClick={()=>show('BIOS')}>
              {t('console.bios.f2')}<span aria-hidden="true">›</span>
            </button>}
          {(!remote || remote.consoleActions) ? <>
            {item('文件共享',()=>{show('');setSharing(true);})}
            {item(t('console.snapshots.title'),()=>{show(''); setSnapshots(true);})}
            {item('安装 Sanaka 增强功能程序',()=>show('增强工具'))}
          </> : <div className="android-menu-info">更新对方设备的 Sanaka 后可使用文件共享、快照和增强光盘。</div>}
          {item('Ctrl + Alt + Del',()=>void action('keys'))}
          {item('Esc',()=>void action('esc'))}
        </>}
        {menu==='视图设置' && <>
          <button className="console-dropdown__item" role="menuitem" onClick={()=>show('更多')}>‹　视图设置</button>
          <button className="console-dropdown__item" role="menuitemcheckbox" aria-checked={reserveGap} onClick={()=>{
            setReserveGap(!reserveGap);
            if(!window.SanakaNative?.write('landscapeGap',reserveGap?'0':'1'))setMessage('留边设置仅在本次生效');
          }}>横屏预留手势区<span className="android-gap-switch" aria-hidden="true"/></button>
          <div className="android-input-label">鼠标光标</div>
          {([['arrow','箭头'],['dot','小黑点'],['none','无']] as const).map(([value,label])=>
            <button key={value} className="console-dropdown__item" role="menuitemradio" aria-checked={value===cursorStyle} onClick={()=>{
              setCursorStyle(value);
              if(!window.SanakaNative?.write('cursorStyle',value))setMessage('光标设置仅在本次生效');
            }}>{label}{cursorStyle===value && <span aria-hidden="true">✓</span>}</button>)}
        </>}
        {menu==='BIOS' && <>
          <BiosChoices select={key=>{show('');setBiosTarget(key);}}/>
          {item('返回',()=>show('更多'))}
        </>}
        {menu==='增强工具' && <>
          <div className="android-menu-info">请选择虚拟机内实际安装的系统</div>
          {item('Windows',()=>void action('tools',{os:'windows'}))}
          {item('Linux',()=>void action('tools',{os:'linux'}))}
          {item('返回',()=>show('更多'))}
        </>}
        {menu==='电源' && <>
          {item('在后台运行',back)}
          {item('关机',()=>void action('shutdown'))}
          {item('强制关机',()=>show('强制关机'),true)}
        </>}
        {(menu==='重启'||menu==='强制关机') && <>
          <div className="android-menu-info">未保存的工作可能丢失。</div>
          {item('确认'+menu,()=>void action(menu==='重启'?'reset':'force'),true)}
          {item('取消',()=>show(''))}
        </>}
      </div>}
    </div>
    <div className="android-keybar" aria-hidden={wide && folded} role="toolbar" aria-label="虚拟机键盘"
      onTouchStart={e=>{const t=e.touches[0]; swipe.current={x:t.clientX,y:t.clientY};}}
      onTouchEnd={e=>{
        const t=e.changedTouches[0], dy=t.clientY-swipe.current.y;
        if(Math.abs(dy)>Math.max(18,Math.abs(t.clientX-swipe.current.x)) && folded!==(dy>0)) fold(dy>0);
      }}>
      {keyboard}
      <div ref={row} className="android-key-row" role="group" aria-label="快捷键">
        {modifierKeys.map(k=>key(k,true))}
        {specialKeys.map(k=>key(k,false))}
      </div>
      <button aria-label={folded?'展开快捷键':'收起快捷键'} aria-expanded={!folded} onClick={()=>fold(!folded)}>
        {arrow}
      </button>
    </div>
    {(message || (remote && display==='正在连接…')) && <div role="status" className="android-feedback">{message || display}</div>}
  </div>;
}
