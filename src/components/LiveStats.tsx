import { useEffect, useState, type RefObject } from 'react';
import type RFB from '@novnc/novnc';
import { android, native } from '../android/platform';
import { link } from './LinkSheet';
import { usePresence } from '../hooks/usePresence';
import { useAppStore } from '../store/AppStore';
import { countUpdates, cpuUsage, type DeviceSample } from './liveCounters';
import './live-stats.css';

export function LiveStatsToggle({ checked, toggle }: { checked: boolean; toggle: () => void }) {
  const { settings } = useAppStore();
  return <button type="button" className="console-dropdown__item live-toggle" role="menuitemcheckbox" aria-checked={checked} onClick={toggle}>
    <svg width="21" height="21" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M3 4v16h18M6 14l4-5 4 3 6-7"/>
    </svg>
    {settings.language === 'zh-CN' ? '运行实况' : 'Live stats'}<span aria-hidden="true"/>
  </button>;
}

async function device(remoteId?: string): Promise<DeviceSample> {
  if (remoteId) return link<DeviceSample>('stats', { id: remoteId });
  if (android) return JSON.parse(await native('deviceStats'));
  if (window.sanakaLink) return link<DeviceSample>('deviceStats');
  if (!window.sanakaWebAPI?.isWebMode) throw Error();
  const response = await fetch('./api/device-stats', { cache: 'no-store' });
  if (!response.ok) throw Error();
  return response.json();
}

type Point = { stream: number; system: number; time: number };
const percent = (n?: number | null) => typeof n === 'number' && Number.isFinite(n) && n >= 0 && n <= 100 ? `${n.toFixed(1)}%` : '—';
const fps = (n?: number) => n === undefined ? '—' : n.toFixed(1);
const samples = 30;
function History({ values }: { values: Point[] }) {
  const max = Math.ceil(Math.max(60, ...values.map(v => Math.max(v.stream, v.system))) / 30) * 30;
  return <svg className="live-graph" viewBox="0 0 180 36" preserveAspectRatio="none" aria-hidden="true">
    <path d="M0 3h180M0 18h180M0 33h180" stroke="#ffffff28" strokeDasharray="2 3"/>
    <g key={values[values.length-1]?.time} className="live-traces">
      {(['system','stream'] as const).map(kind => {
        const y = (v: Point) => 33 - 30 * v[kind] / max;
        const points = values.map((v,i) => `${177 - (values.length-1-i)*6},${y(v)}`).join(' ');
        return <g key={kind} className={'live-'+kind}>
          <polyline points={points} stroke="currentColor" strokeWidth="1.35" vectorEffect="non-scaling-stroke" fill="none" strokeLinejoin="round" strokeLinecap="round"/>
        </g>;
      })}
    </g>
  </svg>;
}

type Props = { open: boolean; client?: RefObject<RFB | null>; remoteId?: string };
export function LiveStats({ open, client, remoteId }: Props) {
  const { mounted, visible } = usePresence(open);
  const [history, setHistory] = useState<Point[]>([]);
  const [resolution, setResolution] = useState('—');
  const [host, setHost] = useState<{cpu?: number|null; memory?: number|null; scope?: string}>({});
  useEffect(() => {
    if (!open) return;
    setHistory([]); setHost({}); setResolution('—');
    const counter = client?.current && countUpdates(client.current);
    let disposed = false, frame = 0, ticks = 0, reading = false, sampling = false;
    let previous: DeviceSample | undefined;
    let last: { frames: number; ticks: number; time: number } | undefined;
    let lastHost = performance.now();
    const refresh = () => { ticks++; frame = requestAnimationFrame(refresh); };
    frame = requestAnimationFrame(refresh);
    async function readDisplay() {
      if (reading || disposed || document.hidden) return;
      reading = true;
      try {
        const data: [number,number,number] | undefined = android ? JSON.parse(await native('displayStats')) : counter?.read();
        if (!data || disposed) return;
        const [frames,width,height] = data, time = performance.now();
        setResolution(width && height ? `${width} × ${height}` : '—');
        if (last && frames >= last.frames && time - last.time > 100 && time - last.time < 2000) {
          const elapsed = (time - last.time) / 1000;
          const point = { time, stream: (frames-last.frames)/elapsed, system: (ticks-last.ticks)/elapsed };
          setHistory(old => [...old.slice(-samples), point]);
        } else setHistory([]);
        last = {frames,ticks,time};
      } catch { if (!disposed) { last = undefined; setHistory([]); setResolution('—'); } }
      finally { reading = false; }
    }
    async function readHost() {
      if (disposed || document.hidden) return;
      if (performance.now() - lastHost > 3000) { previous = undefined; setHost({}); }
      if (sampling) return;
      sampling = true;
      try {
        const current = await device(remoteId);
        if (disposed) return;
        setHost({cpu: cpuUsage(previous, current), memory: current.memory, scope: current.scope});
        previous = current;
        lastHost = performance.now();
      } catch { if (!disposed) { previous = undefined; setHost({}); } }
      finally { sampling = false; }
    }
    void readDisplay(); void readHost();
    const displayTimer = window.setInterval(readDisplay, 500);
    const deviceTimer = window.setInterval(readHost, 1000);
    return () => {
      disposed = true;
      counter?.dispose(); cancelAnimationFrame(frame);
      clearInterval(displayTimer); clearInterval(deviceTimer);
    };
  }, [open, client, remoteId]);
  if (!mounted) return null;
  const latest = history[history.length-1];
  const scope = host.scope === 'sanaka' ? 'Sanaka CPU' : host.scope === 'app' ? 'App CPU' : host.scope === 'idle' ? 'CPU est.' : 'CPU';
  return <aside className="live-stats" data-visible={visible} aria-label="Live stats" aria-live="off">
    <div className="live-pair">
      <div className="live-stream">Stream FPS<b>{fps(latest?.stream)}</b></div>
      <div className="live-system">System FPS<b>{fps(latest?.system)}</b></div>
    </div>
    <div className="live-size">Resolution<b>{resolution}</b></div>
    <div className="live-usage"><span>{scope}<b>{percent(host.cpu)}</b></span><span>RAM<b>{percent(host.memory)}</b></span></div>
    <History values={history}/>
  </aside>;
}
