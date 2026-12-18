import { useCallback, useEffect, useRef, useState } from 'react';

const stages: Record<string,[string,string]> = {
  start:['准备操作','Preparing'], check:['检查镜像','Checking image'], copy:['创建工作副本','Creating working copy'],
  readfile:['读取源文件','Reading source file'], savefile:['保存文件','Saving file'], saveimage:['导出镜像','Saving image'],
  boot:['启动维护系统','Starting maintenance system'], attach:['连接磁盘','Connecting disk'],
  probe:['识别分区','Detecting partitions'], table:['读取分区表','Reading partition table'],
  mount:['挂载文件系统','Mounting filesystem'], directory:['读取文件列表','Reading directory'],
  resize:['调整文件系统大小','Resizing filesystem'], format:['格式化分区','Formatting partition'],
  transfer:['传输文件','Transferring file'], sync:['同步数据','Syncing data'], done:['释放磁盘','Detaching disk'],
  verify:['核对操作结果','Verifying result'], complete:['操作完成','Completed'], cancel:['已取消','Cancelled'],
  failed:['操作失败','Failed'], inspect:['加载磁盘','Loading disk'], list:['打开目录','Opening directory'],
  import:['导入文件','Importing file'], export:['导出文件','Exporting file'], exportImage:['导出镜像','Exporting image'],
  create:['新建分区','Creating partition'], delete:['删除分区','Deleting partition'], mkdir:['新建文件夹','Creating folder'],
  rename:['重命名','Renaming'],remove:['删除文件','Deleting file'],trash:['删除镜像','Deleting image']
};
type Entry={stage:string;percent:number;time:number;detail?:string};
const clock=(t:number)=>new Date(t).toLocaleTimeString([], {hour12:false});
export function useDiskActivity() {
  const [entries,setEntries]=useState<Entry[]>([]);
  const [started,setStarted]=useState(0);
  const [now,setNow]=useState(0);
  const [eta,setEta]=useState(0);
  const initial={op:'',start:0,percent:0,since:0,stage:'',first:0,listing:false,cold:false};
  const state=useRef(initial);
  const samples=useRef(new Map<string,number>());
  const report=useCallback(({stage,percent}:{stage:string;percent:number},detail='')=>{
    const time=Date.now(),s=state.current;
    if(!s.op||!stages[stage])return;
    if(s.stage!==stage){s.since=time;s.stage=stage;s.first=percent;setEta(0);}
    if(stage==='boot')s.cold=true;
    const ranges:Record<string,[number,number]>={copy:[5,12],readfile:[12,16],savefile:[95,99],saveimage:[5,99]};
    if(stage==='transfer'||ranges[stage]){
      const end=stage==='transfer'?86:100;
      if(time-s.since>=400 && percent>s.first && percent<end)
        setEta(time+Math.round((time-s.since)*(end-percent)/(percent-s.first)));
      if(ranges[stage]){const [low,high]=ranges[stage];percent=Math.round(low+(high-low)*percent/100);}
    }
    if(stage==='complete')percent=100;
    else if(stage==='failed'||stage==='cancel')percent=s.percent;
    else if(s.op==='inspect')percent=s.listing?70+Math.floor(percent*.3):Math.floor(percent*.7);
    else if(s.listing && s.op!=='list')percent=95+Math.floor(percent*.05);
    s.percent=Math.max(s.percent,percent);
    const item={stage,percent:s.percent,time,detail};
    setEntries(prev=>[...(prev[prev.length-1]?.stage===stage?prev.slice(0,-1):prev.slice(-99)),item]);
    setNow(time);
  },[]);
  useEffect(()=>{
    const disks=window.electronAPI.disks;
    const off=disks.onDiskProgress?.(report);
    return ()=>{off?.();void disks.closeWorkspace?.();};
  },[report]);
  useEffect(()=>{
    if(!started)return;
    const timer=setInterval(()=>setNow(Date.now()),500);
    return ()=>clearInterval(timer);
  },[started]);
  const begin=(op:string)=>{
    const time=Date.now();state.current={...initial,op,start:time};
    setStarted(time);setEta(0);report({stage:op,percent:0});
  };
  const finish=(stage:string,detail='')=>{
    const s=state.current;
    if(!s.op)return;
    if(stage==='complete'&&['inspect','list'].includes(s.op))samples.current.set(s.cold?'cold':s.op,Date.now()-s.start);
    report({stage,percent:stage==='complete'?100:s.percent},detail);
    s.op='';setStarted(0);
  };
  const directory=()=>{state.current.listing=true;report({stage:'list',percent:0});};
  const predicted=eta||started+(samples.current.get(state.current.cold?'cold':state.current.op)||0);
  return {begin,finish,directory,entries,started,now,predicted};
}

export function DiskActivity({activity,zh}:{activity:ReturnType<typeof useDiskActivity>;zh:boolean}) {
  const {entries,started,now,predicted}=activity;
  const current=entries[entries.length-1];
  if(!current)return null;
  const label=(s:string)=>stages[s]?.[zh?0:1]||s;
  const remaining=predicted-now;
  const time=!started?clock(current.time):remaining>1000?`${zh?'预计完成':'ETA'} ${clock(predicted)}`:
    `${zh?'已用':'Elapsed'} ${Math.max(0,Math.floor((now-started)/1000))} ${zh?'秒':'s'}`;
  return <div className="disk-activity" data-failed={current.stage==='failed'}>
    <div className="disk-activity__head"><strong role="status">{label(current.stage)}</strong><small>{time}</small>
      {!!started&&current.percent>0&&<b>{current.percent}%</b>}</div>
    {!!started&&<div className="disk-track" role="progressbar" aria-label={label(current.stage)} aria-valuenow={current.percent||undefined}>
      <div style={{width:`${current.percent||22}%`}}/>
    </div>}
    <details><summary>{zh?'操作日志':'Activity log'}</summary><div className="disk-log" role="log">
      {[...entries].reverse().map((e,i)=><div key={i}><time>{clock(e.time)}</time><span>{label(e.stage)} {e.detail}</span><small>{e.percent}%</small></div>)}
    </div></details>
  </div>;
}
