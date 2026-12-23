import { useEffect, useState } from 'react';
import { native } from './platform';
import './cores.css';

const profiles = {
  eco: ['省电', 'M20 4C8 3 3 9 5 16c6 5 15 1 15-12ZM3 21l11-11'],
  high: ['高性能', 'M3 18a10 10 0 1 1 18 0H3ZM12 15l5-6M12 15v.1'],
  max: ['疯狂性能模式', 'M14 2 4 14h7l-1 8 10-12h-7l1-8Z']
} as const;
type Mode = keyof typeof profiles;
const durations=[3,5,10,15,30,60,0];
function durationText(n:number){return n===0?'∞ 无限':`${n} 分钟`;}
type Report = {
  minutes?: number;
  cpus: {id: number; khz: number}[];
  mode: Mode;
  preview: number[];
  manual: number[];
  actual: number[];
  limited: boolean;
  systemScheduling?: boolean;
  grouped: boolean;
  verified: boolean;
};

export function CoreAllocation({ id, close }: {id?:string; close?:()=>void}) {
  const [report,setReport] = useState<Report>();
  const [manual,setManual] = useState<number[] | null>(null);
  const [error,setError] = useState('');
  const [busy,setBusy] = useState(true);
  const [drag,setDrag]=useState<number>();
  async function request(change: {mode?:Mode; manual?:string; minutes?:number} = {}) {
    setBusy(true);
    setError('');
    try {
      const value:Report = JSON.parse(await native('coreAllocation',{id,...change}));
      setReport(value);
      const visible = value.manual.filter(n=>value.cpus.some(cpu=>cpu.id===n));
      setManual(id && value.manual.length ? visible : null);
      if (change.manual!==undefined) close?.();
    } catch (e) {
      setError(e instanceof Error ? e.message : '无法读取设备核心信息');
    } finally { setBusy(false);setDrag(undefined); }
  }
  useEffect(()=>{void request();},[id]);
  const selected = manual ?? report?.preview ?? [];
  const all = report?.cpus.map(cpu=>cpu.id) ?? [];
  const minutes=drag??report?.minutes??5;
  const warn=minutes===0 || minutes>5;
  function commit(value:string){
    const next=durations[Number(value)];
    if(next!==(report?.minutes??5) && !busy) void request({minutes:next});else setDrag(undefined);
  }
  const toggle = (n:number) => setManual(selected.includes(n) ? selected.filter(i=>i!==n) : [...selected,n]);
  return <div className="core-policy" aria-busy={busy}>
    {id ? <h2>虚拟机性能设置</h2> : <strong className="field__label">核心分配</strong>}
    {!report && busy && <small role="status">正在读取可用核心…</small>}
    {report && <>
      {id ? <div className="core-policy__tabs" aria-label="调度方式" role="group">
        <button type="button" disabled={busy} aria-pressed={!manual} onClick={()=>setManual(null)}>智能调度</button>
        <button type="button" disabled={busy} aria-pressed={!!manual} onClick={()=>setManual(selected)}>手动选择</button>
      </div> : <div className="core-policy__tabs" aria-label="核心分配" role="group">
        {(Object.keys(profiles) as Mode[]).map(key=><button type="button" key={key} disabled={busy}
          aria-pressed={report.mode===key} onClick={()=>void request({mode:key})}>
          <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={profiles[key][1]}/></svg>
          {profiles[key][0]}
        </button>)}
      </div>}
      {!all.length ? <small>无法读取核心编号，交由系统调度。</small> : <>
        <div className="core-policy__summary">
          <strong>{manual?'已选择':'可能使用的核心'} · {selected.length} / {all.length}</strong>
          {id ? <button type="button" disabled={busy} onClick={()=>setManual(all)}>全选</button> : <span>CPU 编号</span>}
        </div>
        {id ? <div className="core-policy__grid">
          {report.cpus.map(({id:n,khz})=><label key={n} className="core-policy__tile" data-on={selected.includes(n)}>
            <input type="checkbox" aria-label={`CPU ${n}`} checked={selected.includes(n)} disabled={busy} onChange={()=>toggle(n)} />
            <span>CPU {n}{khz>0 && <small>{(khz/1e6).toFixed(2)} GHz</small>}</span>
          </label>)}
        </div> : <div className="core-policy__chips">
          {all.map(n=><span key={n} data-on={selected.includes(n)} aria-label={`CPU ${n}${selected.includes(n)?' 可用':' 未选'}`}>{n}</span>)}
        </div>}
        {id && report.actual.length>0 && <small>当前允许使用 CPU {report.actual.join('、')}</small>}
        {id && manual && !manual.length && <small role="alert">请至少选择一个核心。</small>}
        {id && report.manual.some(n=>!all.includes(n)) && <small>上次选择的部分核心暂时不可用，系统恢复后会自动重试。</small>}
        {!manual && <small>{id && `跟随通用设置 · ${profiles[report.mode][0]}。`}
          {report.systemScheduling ? '设备温度较高，已暂停性能保持，暂由 Android 分配核心。' :
            report.limited ? '系统正在省电或设备温度较高，暂时按省电模式调度。' :
            report.mode==='max' ? '允许使用全部可用核心，可能增加功耗和发热。' :
            !report.grouped ? '未区分性能分组，省电模式限制可用核心数量。' :
            report.mode==='high' ? '优先使用性能较强的核心。' : '优先使用低功耗核心。'}
          {!id && ' 智能调度会根据温度和系统省电状态调整范围。'}
        </small>}
        {id && <small>勾选后转为手动选择，仅对此虚拟机生效。虚拟 CPU 数量保持不变。</small>}
        {!id && report.manual.length>0 && <small>正在运行的虚拟机使用手动选择，不受此设置影响。</small>}
        {!report.verified && <small role="alert">暂时无法确认虚拟机的核心分配，系统可能限制了可用范围。</small>}
      </>}
    </>}
    {report && !id && <div className="core-hold">
      <div className="core-policy__summary">
        <strong>处理器性能保持时间</strong><output key={minutes}>{durationText(minutes)}</output>
      </div>
      <input aria-label="处理器性能保持时间" aria-valuetext={durationText(minutes)} type="range" min={0} max={6} step={1}
        disabled={busy} value={durations.indexOf(minutes)} onChange={e=>setDrag(durations[Number(e.currentTarget.value)])}
        onPointerUp={e=>commit(e.currentTarget.value)} onPointerCancel={()=>setDrag(undefined)}
        onKeyUp={e=>commit(e.currentTarget.value)} onBlur={e=>{if(drag!==undefined)commit(e.currentTarget.value);}}/>
      <div className="core-hold__scale" aria-hidden="true">{durations.map(n=><span key={n}>{n||'∞'}</span>)}</div>
      <small>从虚拟机启动时开始计时。到期后停止向系统发送性能提示，核心分配仍然有效。</small>
      <div className="core-hold__notice" data-show={warn} aria-hidden={!warn}><div><aside>
        <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true"><path d="M10 4Q12 1 14 4L22 19Q23 21 20 21H4Q1 21 2 19Z"/><path d="M12 8v6m0 2v2"/></svg>
        <div><strong>{minutes===0?'持续调度至虚拟机关机':'长时间保持高性能'}</strong>
        <p>长时间运行可能增加耗电和发热，触发处理器降频。系统省电模式也可能限制后续的峰值性能。设备温度升高时，Sanaka 会暂时停止性能提示。</p></div>
      </aside></div></div>
    </div>}
    {report && id && <small>性能保持时间 · {durationText(minutes)}（跟随通用设置）</small>}
    {!id && <div className="core-policy__summary">
      <strong>后台运行</strong>
      <button type="button" onClick={()=>void native('batterySettings').catch(()=>setError('请在系统设置中打开 Sanaka 的应用信息，查看电池设置'))}>打开应用信息</button>
      <small>虚拟机运行时会保持 CPU 唤醒，熄屏后也会耗电。如果切到后台后明显变慢，可在系统电池设置中允许 Sanaka 后台运行。</small>
    </div>}
    {error && <small role="alert">{error}</small>}
    <div className="core-policy__actions">
      {(error || (report && (!report.verified || !all.length))) && <button type="button" disabled={busy} onClick={()=>void request()}>刷新</button>}
      {id && <><button type="button" onClick={close}>取消</button>
        <button type="button" className="accent" disabled={busy || !selected.length} onClick={()=>void request({manual:manual?.join(',')??''})}>应用</button></>}
    </div>
  </div>;
}
