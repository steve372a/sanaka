import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { native } from './platform';

const items = [
  ['vulkan', 'Vulkan 1.1 或更高版本'], ['device', 'Direct3D 9 设备创建'],
  ['shaders', '着色器模型 3.0'], ['srgb', 'sRGB 读写'], ['blend', '透明混合'],
  ['pixels', '三角形绘制与像素回读'], ['adapter', 'VMware SVGA 3D 初始化'],
  ['dxt', 'DXT1 / 3 / 5 纹理绘制'], ['bc', '原生 BC 纹理压缩'], ['clip', '着色器裁剪距离']
] as const;
type Report = Partial<Record<typeof items[number][0], boolean>>;
export function gpuSummary(report: Report) {
  const passed = items.filter(([key]) => report[key] === true).length;
  const score = Math.round(100 * passed / items.length);
  const note = score === 0 ? '您的设备不支持 3D Vulkan。可能该显卡不奏效，或无法启动虚拟机。'
    : score < 100 ? '可能无法正常使用 3D 显卡。' : '设备通过全部测试。';
  return { passed, score, note };
}

export function GpuCompatibility({ close }: { close: (completed?: boolean) => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const active = useRef(false);
  const [phase, setPhase] = useState<'ask'|'start'|'renderer'|'adapter'|'complete'|'done'|'error'>('ask');
  const [report, setReport] = useState<Report>({});
  useEffect(() => {
    const el = dialog.current!;
    el.showModal();
    const stage = (e: Event) => {
      const value = (e as CustomEvent).detail;
      if (active.current && (value === 'renderer' || value === 'adapter')) setPhase(value);
    };
    const back = (e: Event) => { e.preventDefault(); close(); };
    window.addEventListener('android:gpuProgress', stage);
    window.addEventListener('android:back', back);
    return () => {
      if (active.current) { active.current = false; void native('gpuCancel').catch(() => {}); }
      window.removeEventListener('android:gpuProgress', stage);
      window.removeEventListener('android:back', back);
      el.close();
    };
  }, []);
  async function start() {
    if (active.current) return;
    active.current = true;
    setPhase('start');
    const started = performance.now();
    try {
      const result = JSON.parse(await native('gpuCheck'));
      if (typeof result?.vulkan !== 'boolean') throw new Error();
      if (!active.current) return;
      setPhase('complete');
      await new Promise(resolve => setTimeout(resolve, Math.max(220, 700 - (performance.now() - started))));
      if (active.current) { setReport(result); setPhase('done'); }
    } catch { if (active.current) setPhase('error'); }
    finally { active.current = false; }
  }
  const { score, passed, note } = gpuSummary(report);
  const finished = phase === 'done';
  const busy = phase === 'start' || phase === 'renderer' || phase === 'adapter' || phase === 'complete';
  return createPortal(<dialog ref={dialog} className="gpu-test" aria-labelledby="gpu-title" onCancel={e=>{e.preventDefault();close();}}>
    <div className="gpu-test__body" key={finished ? 'report' : 'intro'}>
      <header>
        {finished && <div className="gpu-test__score" aria-label={`${score} 分`}>
          <svg viewBox="0 0 80 80" aria-hidden="true"><circle cx="40" cy="40" r="35"/><circle cx="40" cy="40" r="35" pathLength="100" strokeDasharray={`${score} 100`}/></svg>
          <strong>{score}</strong><small>分</small>
        </div>}
        <div><h2 id="gpu-title">{finished ? '兼容性测试结果' : '3D 显卡兼容性测试'}</h2>
          <span>VMware SVGA 3D{finished && ` · 通过 ${passed}/${items.length} 项`}</span></div>
      </header>
      {phase === 'ask' && <p>该显卡需要通过兼容性测试，要测试吗？<br/>可以跳过测试，直接使用这张显卡。</p>}
      {busy && <div role="status"><p>{phase === 'start' ? '正在准备测试…' : phase === 'renderer' ? '正在检测 Vulkan 并绘制测试图形…' : phase === 'adapter' ? '正在初始化虚拟显卡…' : '测试完成'}</p>
        <progress aria-label="兼容性测试进度" max="3" value={phase === 'start' ? 0 : phase === 'renderer' ? 1 : phase === 'adapter' ? 2 : 3}/></div>}
      {phase === 'error' && <p role="alert">测试未完成，请检查 3D 运行组件后重试。您仍可使用这张显卡。</p>}
      {finished && <><ul>{items.map(([key,label]) => <li key={key}>{label}
        <svg role="img" aria-label={report[key] ? '通过' : '未通过'} data-ok={!!report[key]} viewBox="0 0 24 24">
          <path d={report[key] ? 'm4 12 5 5L20 6' : 'm6 6 12 12M18 6 6 18'}/>
        </svg></li>)}</ul>
        <p className="gpu-test__note" role="status">{note}</p>
        <small>{report.dxt && !report.bc && 'DXT 纹理已通过软件解码。'}分数按通过项占比计算。Aero 还取决于虚拟机内的驱动和桌面合成状态。</small></>}
    </div>
    <footer>
      {finished && <button type="button" onClick={start}>重新测试</button>}
      <button type="button" className={finished ? 'button button--primary' : ''} onClick={() => close(finished)}>{finished ? '完成' : busy ? '取消测试' : '跳过'}</button>
      {!busy && !finished && <button type="button" className="button button--primary" onClick={start}>{phase === 'error' ? '重试' : '开始测试'}</button>}
    </footer>
  </dialog>,document.body);
}
