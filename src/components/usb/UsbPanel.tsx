import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { android, native } from '../../android/platform';
import pc from './pc.webp';
import pcHost from './pc0.webp';
import pcGuest from './pc1.webp';
import phone from './phone.webp';
import phoneHost from './phone0.webp';
import phoneGuest from './phone1.webp';
import './usb.css';

type Device = {key:string;name:string;vid:number;pid:number;attached:boolean;remember:string;reason?:string};
type Props = {id:string;title:string;open:boolean;setOpen:(open:boolean)=>void};
type Scene = ReturnType<typeof import('./scene').mount>;
const frames = android ? [phone,phoneHost,phoneGuest] : [pc,pcHost,pcGuest];
const hex = (n:number)=>n.toString(16).padStart(4,'0').toUpperCase();
const code = (d:Device)=>`${hex(d.vid)}:${hex(d.pid)}`;
async function usb<T>(id:string,op:string,key?:string):Promise<T>{
  const q={id,op,key};
  return android ? JSON.parse(await native('physicalUsb',q)) : await window.sanakaLink!.call({...q,action:'physicalUsb'}) as T;
}
function Models({chosen,title,choose}:{chosen:number|null;title:string;choose:(i:number)=>void}){
  const canvas=useRef<HTMLCanvasElement>(null);
  const scene=useRef<Scene>();
  const [live,setLive]=useState(false);
  const started=useRef(false);
  useEffect(()=>{
    const target=canvas.current!;
    let disposed=false;
    const lost=()=>{if(!disposed)setLive(false);};
    target.addEventListener('webglcontextlost',lost);
    void import('./scene').then(({mount})=>{
      if(disposed || started.current || !target.getContext('webgl2',{alpha:true,antialias:true,powerPreference:'high-performance'}))return;
      scene.current=mount(target,android);
      setLive(true);
    }).catch(lost);
    return ()=>{disposed=true;target.removeEventListener('webglcontextlost',lost);scene.current?.dispose();scene.current=undefined;};
  },[]);
  useEffect(()=>{if(chosen!==null){started.current=true;scene.current?.select(chosen);}},[chosen]);
  return <div className={'usb-stage'+(chosen!==null?' usb-moving':'')}>
    <canvas ref={canvas} aria-hidden style={{visibility:live?'visible':'hidden'}}/>
    {!live && <img alt="" src={frames[chosen===null?0:chosen+1]}/>}
    {[android?'这部手机':'这台电脑',title].map((name,i)=><button key={i} type="button" disabled={chosen!==null}
      onPointerEnter={()=>scene.current?.hover(i)} onPointerLeave={()=>scene.current?.hover(null)} onClick={()=>choose(i)}>
      <strong>{i?'虚拟机':'宿主机'}</strong><span>{name}</span></button>)}
  </div>;
}

export function UsbPanel({id,title,open,setOpen}:Props){
  const [items,setItems]=useState<Device[]>([]);
  const [target,setTarget]=useState<Device|null>(null);
  const [chosen,setChosen]=useState<number|null>(null);
  const [remember,setRemember]=useState(false);
  const [message,setMessage]=useState('');
  const [error,setError]=useState('');
  const [ready,setReady]=useState(false);
  const [refresh,setRefresh]=useState(0);
  const previous=useRef<Set<string>>();
  const current=useRef(target);current.current=target;
  const busy=useRef(false);
  const active=useRef(false);
  const opened=useRef(open);opened.current=open;
  const prefix=`sanaka-usb:${id}:`;
  const muted=useRef(new Set<string>());
  function ignored(d:Device){return muted.current.has(d.key)||!!(d.remember&&localStorage.getItem(prefix+d.remember));}
  function show(d:Device|null){
    setTarget(d);setChosen(null);setRemember(!!d&&ignored(d));setMessage('');setError('');
  }
  function close(){if(!busy.current){show(null);setOpen(false);}}
  useEffect(()=>{
    active.current=true;
    return ()=>{active.current=false;};
  },[]);
  useEffect(()=>{
    let dead=false,timer:number,seq=0;
    async function scan(){
      if(busy.current)return;
      const generation=++seq;
      try{
        const list=await usb<Device[]>(id,'list');
        if(dead||generation!==seq||busy.current)return;
        const added=list.filter(d=>previous.current&&!previous.current.has(d.key)&&!ignored(d)&&!d.attached);
        previous.current=new Set(list.map(d=>d.key));
        for(const k of muted.current)if(!previous.current.has(k))muted.current.delete(k);
        setItems(old=>JSON.stringify(old)===JSON.stringify(list)?old:list);setReady(true);
        const selected=current.current;
        if(selected && !list.some(d=>d.key===selected.key)){
          show(null);setError('USB 设备已拔出');
        }else if(added.length&&!selected&&!document.hidden){
          if(added.length===1)show(added[0]);
          setOpen(true);
        }
      }catch(e){if(!dead&&generation===seq){setReady(true);if(opened.current)setError((e as Error).message);}}
    }
    const change=()=>{clearTimeout(timer);timer=window.setTimeout(scan,220);};
    const unsubscribe=window.sanakaLink?.onUsbChange?.(change);
    // Only Windows receives WM_DEVICECHANGE. Poll visible consoles elsewhere.
    const poll=android||!window.sanakaLink?.windows?window.setInterval(()=>{if(!document.hidden)void scan();},2500):undefined;
    window.addEventListener('android:usbChanged',change);
    document.addEventListener('visibilitychange',change);
    void scan();
    return ()=>{dead=true;clearInterval(poll);clearTimeout(timer);unsubscribe?.();window.removeEventListener('android:usbChanged',change);document.removeEventListener('visibilitychange',change);};
  },[id,refresh,open,setOpen]);
  useEffect(()=>{
    if(!open)return;
    const back=(ev:Event)=>{ev.preventDefault();ev.stopImmediatePropagation();close();};
    const key=(ev:KeyboardEvent)=>{if(ev.key==='Escape')back(ev);};
    window.addEventListener('android:back',back,true);window.addEventListener('keydown',key,true);
    return ()=>{window.removeEventListener('android:back',back,true);window.removeEventListener('keydown',key,true);};
  },[open]);
  if(!open)return null;
  const device=target;
  async function choose(side:number){
    if(busy.current||!device)return;
    if(side===1&&device.reason&&!device.attached){setError(device.reason);return;}
    busy.current=true;setChosen(side);setError('');setMessage(side?'正在连接虚拟机…':'正在归还宿主机…');
    const start=performance.now();
    const wait=(until:number)=>new Promise(resolve=>setTimeout(resolve,Math.max(0,until+start-performance.now())));
    try{
      const result=await usb<{remember:string}>(id,side?'guest':'host',device.key);
      if(!active.current)return;
      if(result.remember){
        if(remember)localStorage.setItem(prefix+result.remember,'1');else localStorage.removeItem(prefix+result.remember);
      }
      if(remember)muted.current.add(device.key);else muted.current.delete(device.key);
      await wait(2100);
      if(!active.current)return;
      const actual=(await usb<Device[]>(id,'list')).find(d=>d.key===device.key);
      if(!actual||actual.attached!==!!side)throw Error('连接状态已变化，请重新选择设备。');
      setMessage(side?'已连接到 '+title:'已归还宿主机');
      await Promise.all([wait(4030),new Promise(resolve=>setTimeout(resolve,750))]);
      if(active.current){busy.current=false;close();setRefresh(n=>n+1);}
    }catch(e){
      if(active.current){busy.current=false;show(null);setError((e as Error).message);setRefresh(n=>n+1);}
    }
  }
  return createPortal(<div className="usb-overlay" onClick={e=>{if(e.target===e.currentTarget)close();}}>
    <section className="usb-sheet" role="dialog" aria-modal="true" aria-label="USB 设备" data-list={!target}>
      <div className="usb-heading"><h2>{target?'将 USB 设备连接到哪里？':'USB 设备'}</h2>
        {target&&<p title={target.name} dir="auto">{target.name}</p>}
      </div>
      {target?<>
        <Models title={title} chosen={chosen} choose={i=>void choose(i)}/>
        {message&&<div className="usb-status" role="status">{message}</div>}
      </>:<div className="usb-list">
        {items.map(d=><button type="button" key={d.key} onClick={()=>show(d)}><b>{d.name}</b><span>{d.attached?'虚拟机':'宿主机'} · {code(d)}{ignored(d)?' · 已静音':''}</span>{d.reason&&<small>{d.reason}</small>}</button>)}
        {!items.length&&<p>{!ready?'正在查找设备…':android?'请通过 OTG 接入 USB 设备。':'请插入 USB 设备。'}</p>}
      </div>}
      {error&&<p role="alert">{error}</p>}
      <footer>
        {device&&<label><input type="checkbox" disabled={chosen!==null} checked={remember} onChange={e=>setRemember(e.target.checked)}/>以后此设备不要提醒我</label>}
        {!target&&<><button onClick={()=>{setError('');setRefresh(n=>n+1);}}>刷新</button>
          <button onClick={()=>{for(const k of Object.keys(localStorage))if(k.startsWith(prefix))localStorage.removeItem(k);muted.current.clear();setRefresh(n=>n+1);}}>恢复提醒</button></>}
        <button disabled={chosen!==null} onClick={close}>{chosen!==null?'请稍候':target?'取消':'关闭'}</button>
      </footer>
    </section>
  </div>,document.body);
}
