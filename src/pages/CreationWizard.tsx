import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { useNavigate } from 'react-router-dom';
import { getUniqueMachineTitle, useAppStore } from '../store/AppStore';
import { consoleRoute, machineRoute } from '../lib/routes';
import { isGuestArchCompatibleWithHost } from '../lib/machine';
import { captureCover, openBook } from '../lib/wizardBook';
import { MaterialSelect } from '../components/MaterialSelect';
import { SwitchGpuDialog } from '../components/VideoMemory';
import videoMemory from '../../runtime/videoMemory.json';
import { BusSelect, WizardStorage, diskSummary } from '../components/WizardStorage';
import { basename, imageName, plannedDisk } from '../lib/imageDraft';
import { changeBus, hostLimits, initialWizard, prepareWizardMachine, selectAccelerator, selectArchitecture,
  type Guest, type WizardSettings } from '../lib/wizardMachine';
import { Glyph, Processor, SystemLogo, type SymbolName } from '../components/WizardArt';
import type { QemuEnvironment } from '../types/electron';
import fish from '../../assets/icons/fish.png';
import css from '../styles/creation-wizard.css?inline';
import '../styles/wizard-layout.css';

const architectures = { x86_64: 'x64', i386: 'x86', aarch64: 'ARM64' };
const steps = ['start', 'os', 'engine', 'hardware', 'store', 'review'];

function Choice({icon, title, description, active, onClick}: {
  icon: SymbolName; title: string; description: string; active?: boolean; onClick: () => void;
}) {
  return <button className={`choice${active ? ' active' : ''}`} aria-pressed={active} onClick={onClick}>
    <span className="art"><Glyph name={icon} size={24}/></span>
    <span><strong>{title}</strong><small>{description}</small></span><Glyph name={active ? 'tick' : 'next'}/>
  </button>;
}

function Segment<T extends string>({values, value, label, change}: {
  values: Record<T, string>; value: T; label: string; change: (next: T) => void;
}) {
  const keys = Object.keys(values) as T[];
  return <div className="seg" role="group" aria-label={label}
    style={{'--n':keys.length, '--index':keys.indexOf(value)} as CSSProperties}><i/>
    {keys.map(k => <button key={k} aria-pressed={k === value} onClick={() => change(k)}>{values[k]}</button>)}
  </div>;
}

function Slider({icon, label, unit, value, min, max, step = 1, change, stops}: {
  stops?: number[];
  icon: SymbolName; label: string; unit: string; value: number; min: number; max: number; step?: number;
  change: (value: number) => void;
}) {
  const show = (n: number) => stops?.[n] ?? n;
  return <label className="slide"><span className="label"><Glyph name={icon}/>{label}</span>
    <output>{show(value)} {unit}</output>
    <input type="range" aria-label={label} aria-valuetext={`${show(value)} ${unit}`} min={min} max={max} step={step}
      disabled={min === max} value={value} onChange={e => change(e.target.valueAsNumber)}
      style={{'--fill': `${max === min ? 100 : 100*(value-min)/(max-min)}%`} as CSSProperties}/>
    <small>{show(min)} {unit}</small><small>{show(max)} {unit}</small>
  </label>;
}

// Keep the original typography, controls and book animation isolated from editor and console styles.
export function CreationWizard() {
  const host = useRef<HTMLDivElement>(null);
  const [root, setRoot] = useState<ShadowRoot>();
  useLayoutEffect(() => {
    const element = host.current!;
    setRoot(element.shadowRoot ?? element.attachShadow({mode: 'open'}));
  }, []);
  return <div ref={host} className="creation-wizard">{root && createPortal(<><style>{css}</style><Wizard/></>, root)}</div>;
}

function Wizard() {
  const navigate = useNavigate();
  const { appMeta, settings, runtimeEnvironment: env, recents, saveNewMachine, openSakaDialog,
    startMachine, setStartError } = useAppStore();
  const t = (cn: string, en: string) => settings.language === 'zh-CN' ? cn : en;
  const systems = { win11: 'Windows', linux: 'Linux', custom: t('其他','Other') };
  const renderers = { auto: t('自动','Auto'), default: env?.platform === 'win32' ? 'Direct3D' : 'Vulkan', opengl: 'OpenGL' };
  const [switchGpu, setSwitchGpu] = useState(false);
  const host = hostLimits(appMeta);
  const [s, set] = useState(() => initialWizard(host));
  const patch = (values: Partial<WizardSettings>) => set(prev => ({ ...prev, ...values }));
  const [index, setIndex] = useState(0);
  const [more, setMore] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [origin, setOrigin] = useState<ReturnType<typeof captureCover> | null>(null);
  const [probe, setProbe] = useState<{key: string; accelerator?: QemuEnvironment['verifiedAccelerator']}>();
  const direction = useRef(1);
  const main = useRef<HTMLElement>(null);
  const page = useRef<HTMLElement>(null);
  const dialog = useRef<HTMLDialogElement>(null);
  const mounted = useRef(true);
  const step = steps[index];
  const arm = s.arch === 'aarch64';
  const install = s.source === 'iso';
  const can3d = !arm && !!env?.binaries.vmvga?.found;
  const vram = s.vram ?? videoMemory.defaultMb;
  const hot = s.cpu > host.cpu * .75 || (!!host.ram && s.ram > host.ram * .75);
  const reduce = settings.reduceMotion || matchMedia('(prefers-reduced-motion: reduce)').matches;
  const probeKey = s.graphics ? 'vmvga' : s.arch;
  const compatible = isGuestArchCompatibleWithHost(env?.arch || appMeta?.arch, s.arch);
  const auto = index >= 2 && s.automatic && compatible;
  const checking = auto && probe?.key !== probeKey;
  const accelerator = selectAccelerator(s, auto && probe?.key === probeKey ? probe.accelerator : undefined);
  const [manager,setManager] = useState(false);
  const [editing,setEditing] = useState(false);
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);
  useEffect(() => {
    if (!checking) return;
    let cancelled = false;
    void window.electronAPI.runtime.getRuntimeEnvironment(probeKey).then(result => {
      if (!cancelled) setProbe({ key: probeKey, accelerator: result.verifiedAccelerator });
    }).catch(() => { if (!cancelled) setProbe({ key: probeKey }); });
    return () => { cancelled = true; };
  }, [checking, probeKey]);

  useLayoutEffect(() => {
    const screen = page.current!;
    main.current!.scrollTop = 0;
    if (origin) return openBook(main.current!, screen, origin, () => setOrigin(null));
    screen.querySelector('h1')?.focus({preventScroll: true});
  }, [index, origin]);
  useLayoutEffect(() => {
    if (error) page.current?.querySelector('.error')?.scrollIntoView({block: 'nearest'});
  }, [error]);
  useLayoutEffect(() => {
    if (more && step === 'hardware') page.current?.querySelector('.more')?.scrollIntoView({block:'nearest', behavior:reduce ? 'instant' : 'smooth'});
  }, [more, step, reduce]);

  function go(next: number) {
    direction.current = Math.sign(next - index);
    setError('');
    setIndex(next);
  }
  function cancel() {
    if (index === 0) navigate('/');
    else dialog.current?.showModal();
  }
  function begin(source: WizardSettings['source']) {
    if (source !== s.source) { set({...initialWizard(host), source}); setMore(false); }
    go(1);
  }
  function chooseOS(os: Guest, button: HTMLButtonElement) {
    const animate = !reduce && typeof button.animate === 'function';
    if (animate) setOrigin(captureCover(button, page.current!));
    if (s.os !== os) patch({os, name: '', tools: false,
      ram: Math.min(initialWizard(host).ram, os === 'win11' ? 4 : 2)});
    go(2);
    if (animate) direction.current = 0;
  }
  async function importMachine() {
    setBusy(true);
    setError('');
    try {
      const opened = await openSakaDialog();
      if (opened && mounted.current) navigate(opened.kind === 'machine' ? machineRoute(opened.machineId, opened.path) : '/machines/new', {replace:true});
    } catch { setError(t('无法读取虚拟机，请检查所选配置。','Could not read this machine. Check the selected configuration.')); }
    finally { setBusy(false); }
  }
  async function create() {
    if (!s.name.trim()) return setError(t('请填写虚拟机名称。','Enter a machine name.'));
    setBusy(true);
    setError('');
    try {
      const machine = await prepareWizardMachine(s, accelerator, disk=>set(prev=>({...prev,
        disks:prev.disks.map(d=>d.id===disk.id?disk:d),copyIds:prev.copyIds.filter(id=>id!==disk.id)})));
      const path = await saveNewMachine(machine);
      if (!path) throw new Error('Save failed');
      if (!mounted.current) return;
      const details = machineRoute(machine.id, path);
      if (!s.start) return navigate(details, {replace:true});
      try {
        const result = await startMachine(path);
        if (!result.ok) return navigate(details, {replace:true});
        const machineId = result.machineId ?? machine.id;
        if (s.tools && s.os === 'win11' && !arm) {
          const mountedTools = await window.electronAPI.runtime.changeMedia({machineId, op:'add-tools', isoPath:''}).catch(() => null);
          if (!mountedTools?.ok) setStartError({title:t('增强功能光盘未挂载','Tools disc not mounted'),
            description:t('虚拟机已启动。请在控制台的光驱菜单中挂载增强功能。','The machine is running. Mount Sanaka Tools from the console disc menu.')});
        }
        if (mounted.current) navigate(consoleRoute(machineId, result.machinePath), {replace:true});
      } catch {
        setStartError({title:t('虚拟机已创建','Machine created'), description:t('启动失败，请检查配置后重试。','Startup failed. Check the configuration and try again.')});
        if (mounted.current) navigate(details, {replace:true});
      }
    } catch { setError(t('创建失败，请检查镜像、保存目录权限和剩余空间。','Could not create the machine. Check the image, folder permissions and free space.')); }
    finally { setBusy(false); }
  }
  function next() {
    if (busy || origin || manager || editing || step === 'os' || step === 'start') return;
    if (step === 'hardware' && !s.storageReady) patch({storageReady:true,
      disks:install ? [plannedDisk('System',s.os==='win11'?64:32,s.bus,true)] : []});
    if (step === 'review') { if (!checking) void create(); return; }
    if (step === 'store') {
      if (install && !s.iso) return setError(t('请选择光盘镜像。','Choose an installation image.'));
      if (!s.disks.length) return setError(t('请添加虚拟硬盘。','Add a virtual disk.'));
      const suggested = install ? systems[s.os] : imageName(s.disks[0].path);
      if (!s.name) patch({name:getUniqueMachineTitle(suggested, recents.map(r => r.title))});
    }
    go(index + 1);
  }

  const title = (heading: string, subtitle?: string) => <div className="title"><h1 tabIndex={-1}>{heading}</h1>{subtitle && <p>{subtitle}</p>}</div>;
  const row = (label: string, icon: SymbolName, control: ReactNode) => <div className="row">
    <span className="label"><Glyph name={icon} size={17}/>{label}</span>{typeof control === 'string' ? <span className="clip" title={control}>{control}</span> : control}
  </div>;
  const info = (text: string, warn = false) => <div className={warn ? 'info warn' : 'info'}><Glyph name={warn?'warn':'info'} size={17}/><span>{text}</span></div>;
  const toggle = (key: 'network'|'sound'|'graphics', label: string) => <input className="switch" role="switch" type="checkbox"
    aria-label={label} checked={s[key]} onChange={e => patch({[key]:e.target.checked})}/>;
  const check = (key: 'start'|'tools', label: string) => <label className="check"><input type="checkbox" checked={s[key]}
    onChange={e => patch({[key]:e.target.checked})}/>{label}</label>;
  const logo = <div className="badge"><SystemLogo os={s.os}/></div>;
  const cpuLabel = t('处理器','Processors'), ramLabel = t('内存','Memory'), cores = t('核','cores');
  const firmwareLabel = t('启动固件','Firmware'), busLabel = t('磁盘接口','Disk interface');
  const archLabel = t('系统架构','Architecture'), accelLabel = t('加速方式','Acceleration');
  const gpuLabel = t('3D 图形加速','3D acceleration'), rendererLabel = t('3D 渲染器','3D renderer');
  const nameLabel = t('虚拟机名称','Machine name');
  const pressure = host.ram ? t(`本机有 ${host.cpu} 个逻辑处理器，约 ${host.ram} GB 内存。`,`${host.cpu} logical processors · ${host.ram} GB RAM available on this host.`)
    : t(`本机有 ${host.cpu} 个逻辑处理器。`,`${host.cpu} logical processors on this host.`);
  const locked = !!origin || busy || manager;
  const inert = locked ? {inert: ''} : {};
  const progress = Math.round((index + 1) / steps.length * 100);
  const key = (e: React.KeyboardEvent) => {
    if (locked || editing || e.defaultPrevented || dialog.current?.open || e.nativeEvent.isComposing || e.repeat) return;
    if (e.key === 'Escape') { e.preventDefault(); index ? go(index-1) : cancel(); }
    if (e.key === 'Enter' && !(e.target as Element).closest('button,select')) { e.preventDefault(); next(); }
  };

  return <div className={`wizard${reduce?' reduced':''}`} onKeyDown={key} aria-busy={busy}>
    <div id="progress" role="progressbar" aria-label={t('创建进度','Creation progress')} aria-valuenow={progress}><i style={{width:`${progress}%`}}/></div>
    <div className="viewport"><main ref={main} {...inert}>
      <div className="book-shell">
        {origin && <><div className="paper"/><div className="hinge" aria-hidden="true"><div className="binding"/><div className="cover">
          {['front','inside'].map(side => <div key={side} className={side}><SystemLogo os={s.os}/><span>{systems[s.os]}</span></div>)}
        </div></div></>}
        <section id="page" ref={page} key={step} data-step={step} className={direction.current ? 'entrance' : ''} style={{'--dx':`${direction.current * 24}px`} as CSSProperties}>
          {step === 'start' && <>
            <img className="hero swim" src={fish} alt="Sanaka"/>{title(t('你想如何开始？','How would you like to start?'))}
            <div className="stack">
              <Choice icon="iso" title={t('安装操作系统','Install an operating system')} description={t('从 ISO 光盘镜像安装新系统','Install a new system from an ISO image')} onClick={() => begin('iso')}/>
              <Choice icon="disk" title={t('使用已有磁盘','Use an existing disk')} description={t('挂载已安装系统的虚拟硬盘','Attach a disk with a system already installed')} onClick={() => begin('disk')}/>
              <Choice icon="box" title={t('导入虚拟机','Import a machine')} description={t('读取已有的虚拟机配置','Open an existing machine configuration')} onClick={importMachine}/>
              <Choice icon="tune" title={t('自定义创建','Custom setup')} description={t('在一页中快速配置硬件和磁盘','Configure hardware and storage on one page')}
                onClick={() => navigate(`/machines/new?template=win11&fresh=${Date.now()}`, {replace:true})}/>
            </div>
          </>}
          {step === 'os' && <>
            {title(t('选择操作系统','Choose an operating system'),t('选择系统类型，Sanaka 会为你推荐配置。','Sanaka will suggest settings for this system.'))}
            <div className="systems">{(Object.keys(systems) as Guest[]).map(os => <button key={os} className="os" onClick={e => chooseOS(os, e.currentTarget)}>
              <SystemLogo os={os}/>{systems[os]}</button>)}</div>
          </>}
          {step === 'engine' && <>{logo}{title(t('选择运行方式','Choose how to run'),t('请按系统镜像的架构选择。','Match the architecture of your system image.'))}
            {row(archLabel,'arch',<Segment label={archLabel} values={architectures} value={s.arch} change={arch => set(selectArchitecture(s, arch))}/>)}
            <div className="engine"><h2>{accelLabel}</h2><div className="stack">
              <Choice icon="bolt" title={t('自动选择','Automatic')} description={t('根据宿主和客户机架构匹配加速方式','Match acceleration to the host and guest')} active={s.automatic} onClick={() => patch({automatic:true})}/>
              <Choice icon="cpu" title={t('软件模拟','Software emulation')} description={t('需要兼容旧系统或排查启动问题时使用','For older systems or troubleshooting')} active={!s.automatic} onClick={() => patch({automatic:false})}/>
            </div>{info(checking ? t('正在检查硬件加速…','Checking hardware acceleration…') : ['tcg','mttcg'].includes(accelerator)
              ? t(`将使用 ${accelerator.toUpperCase()} 软件模拟运行。`,`Using ${accelerator.toUpperCase()} software emulation.`)
              : t(`将使用 ${accelerator.toUpperCase()} 硬件加速。`,`Using ${accelerator.toUpperCase()} hardware acceleration.`))}</div>
          </>}
          {step === 'hardware' && <>
            <Processor hot={hot}/>{title(t('虚拟硬件','Virtual hardware'))}
            <div className="form">
              <Slider label={cpuLabel} icon="cpu" min={1} max={host.maxCpu} unit={cores} value={s.cpu} change={cpu => patch({cpu})}/>
              <Slider label={ramLabel} icon="ram" min={.5} max={s.arch === 'i386' ? Math.min(4,host.maxRam) : host.maxRam}
                step={.5} unit="GB" value={s.ram} change={ram => patch({ram})}/>
              <div id="pressure" className={hot ? 'high' : ''}>
                {hot ? <><Glyph name="warn" size={16}/>{t('分配偏高，建议为宿主系统保留更多资源。','High allocation. Leave more resources for the host.')}</> : pressure}
              </div>
              {can3d ? row(gpuLabel,'gpu',toggle('graphics',gpuLabel)) : row(t('显示设备','Graphics'),'screen',arm?'VirtIO GPU':'VGA')}
              {can3d && <div className="wizard-vram" data-open={s.graphics} aria-hidden={!s.graphics}
                ref={el => { if (el) el.inert = !s.graphics; }}>
                <div><Slider icon="ram" label={t('显存','Video memory')} unit="MB" stops={videoMemory.steps}
                  min={0} max={videoMemory.steps.length - 1} value={videoMemory.steps.indexOf(vram)}
                  change={i => patch({vram: videoMemory.steps[i]})} /></div>
              </div>}
              {can3d && !s.graphics && row(rendererLabel,'tune',<button type="button" className="renderer-locked"
                aria-haspopup="dialog" onClick={() => setSwitchGpu(true)}><Glyph name="layers" size={17}/>{renderers[s.renderer]}<Glyph name="down" size={16}/></button>)}
              {can3d && s.graphics && row(rendererLabel,'tune',<MaterialSelect wizard label={rendererLabel} value={s.renderer}
                onChange={renderer=>patch({renderer})} options={([
                  {value:'auto', label:renderers.auto, icon:<Glyph name="auto"/>},
                  {value:'default', label:renderers.default, icon:<Glyph name="layers"/>},
                  {value:'opengl', label:renderers.opengl, icon:<Glyph name="cube"/>}
                ] as const)}/>)}
              {s.graphics && s.renderer === 'opengl' && info(t('SanakaGL 目前处于早期开发阶段，完全不稳定，可作为尝试使用。','SanakaGL is experimental and unstable.'),true)}
              <button className="link" aria-expanded={more} onClick={() => setMore(!more)}>
                {more ? t('收起硬件设置','Hide hardware settings') : t('更多硬件设置','More hardware settings')}<Glyph name={more?'down':'next'} size={16}/>
              </button>
              {more && <div className="more">
                {row(firmwareLabel,'firmware',arm ? 'UEFI' : <Segment label={firmwareLabel} values={{uefi:'UEFI',legacy:'Legacy'}}
                  value={s.uefi?'uefi':'legacy'} change={key => patch({uefi:key === 'uefi'})}/>)}
                {row(busLabel,'disk',<BusSelect arm={arm} label={busLabel} value={s.bus} change={bus=>set(changeBus(s,bus))}/>)}
                {row(t('启用网络','Network'),'globe',toggle('network',t('启用网络','Network')))}
                {row(t('启用声音','Sound'),'sound',toggle('sound',t('启用声音','Sound')))}
              </div>}
            </div>
          </>}
          {step === 'store' && <>
            <div className="badge"><Glyph name={s.source} size={44}/></div>{title(t('虚拟机存储','Storage'))}
            <WizardStorage s={s} t={t} patch={patch} setBusy={setBusy} error={setError} manager={manager}
              setManager={setManager} setEditing={setEditing} reduce={reduce}/>
          </>}
          {step === 'review' && <>{logo}{title(t('要按照这个配置建立虚拟机吗？','Create a machine with these settings?'))}
            <div className="form">
              {row(nameLabel,'edit',<input type="text" aria-label={nameLabel} maxLength={80} value={s.name} placeholder={t('输入名称','Enter a name')}
                onChange={e => {setError(''); patch({name:e.target.value});}}/>)}
              <div className="summary">
                {row(t('操作系统','Operating system'),'screen',`${systems[s.os]} · ${architectures[s.arch]}`)}
                {row(accelLabel,'bolt',checking ? t('检查中…','Checking…') : accelerator.toUpperCase())}
                {row(cpuLabel,'cpu',`${s.cpu} ${cores}`)}{row(ramLabel,'ram',`${s.ram} GB`)}
                {row(firmwareLabel,'firmware',s.uefi?'UEFI':'Legacy')}
                {install && row(t('光盘镜像','ISO image'),'iso',basename(s.iso))}
                {s.disks.map((d,i)=><div key={d.id}>{row(`${t('硬盘','Disk')} ${i+1}`,'disk',
                  `${basename(d.path)} · ${diskSummary(d,s.copyIds.includes(d.id),t)}`)}</div>)}
                {row(t('显示设备','Graphics'),'screen',s.graphics ? `VMware SVGA 3D · ${renderers[s.renderer]} · ${vram} MB` : arm ? 'VirtIO GPU' : 'VGA')}
              </div>
              <div className="line">{check('start',t('创建后启动虚拟机','Start after creation'))}
                {s.start && s.os === 'win11' && !arm && check('tools',t('挂载 Sanaka 增强功能光盘','Mount Sanaka Tools'))}
              </div>
            </div>
          </>}
          {error && <div className="error" role="alert">{error}</div>}
        </section>
      </div>
    </main></div>
    <footer {...(editing ? {inert:''} : inert)} aria-hidden={editing}><small>{index > 0 && `${index+1} / ${steps.length}`}</small>
      <button className="button ghost" onClick={cancel}>{t('取消','Cancel')}</button>
      {index > 0 && <button className="button" onClick={() => go(index-1)}><Glyph name="back" size={16}/>{t('上一步','Back')}</button>}
      {index >= 2 && <button className="button primary" disabled={busy || (step === 'review' && checking)} onClick={next}>
        {step === 'review' ? busy ? t('正在创建…','Creating…') : t('创建虚拟机','Create machine') : <>{t('继续','Continue')}<Glyph name="next" size={16}/></>}
      </button>}
    </footer>
    <SwitchGpuDialog open={switchGpu} available={can3d} close={() => setSwitchGpu(false)}
      accept={() => { if (can3d) patch({graphics:true}); setSwitchGpu(false); }} />
    <dialog ref={dialog}><h2>{t('退出创建向导？','Exit setup?')}</h2><p>{t('尚未保存的设置将被清空。','Unsaved settings will be discarded.')}</p>
      <div className="actions"><button className="button" onClick={() => dialog.current?.close()}>{t('继续配置','Keep editing')}</button>
        <button className="button primary" onClick={() => navigate('/', {replace:true})}>{t('退出','Exit')}</button></div>
    </dialog>
  </div>;
}
