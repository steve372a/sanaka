import { LiveStats, LiveStatsToggle } from './LiveStats';
import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import RFB from '@novnc/novnc';
import { ArrowLeftIcon, MoreIcon, ResetIcon, PowerIcon, KeyboardIcon, DisconnectIcon, CpuIcon,
  MemoryIcon, DriveIcon, ScreenIcon, EditIcon, PlayIcon, HomeIcon, ChevronIcon, OpticalDiscIcon } from './ConsoleIcons';
import { ConsoleTopbar } from './ConsoleTopbar';
import type { NoVncScaleMode } from './NoVncViewport';
import { RemoteAudio } from './remoteAudio';
import { observeGuestCursor } from './guestCursor';
import { scaleGuestDisplay } from './viewportScale';
import { usePresence } from '../hooks/usePresence';
import { StatusChip } from './Field';
import logoUrl from '../../assets/icons/fish.png';
import { WindowsCaption } from './WindowsCaption';
import { SharePanel } from './SharePanel';
import { Snapshots } from './Snapshots';
import { BootHelp } from './BootHelp';
import { BiosChoices, BiosConfirm, type FirmwareKey } from './BiosMenu';
import { MachineCard } from './MachineCard';
import { AndroidConsole } from '../android/Controls';
import { android } from '../android/platform';
import { link, Sheet } from './LinkSheet';
import { MachineVisual } from './MachineVisual';
import { useT } from '../hooks/useT';
import { AndroidSharedFiles, FolderIcon } from '../android/SharedFiles';
type Machine = {
  bootFailure?: string;
  biosMenu?: boolean;
  id: string;
  title: string;
  arch: string;
  templateLabel?: string;
  author?: string;
  consoleActions?: boolean;
  status: string;
  cores: number;
  ram: number;
  boot: string;
  revision: string;
};
type Host = { pin: string; addresses: string[]; clients: string[]; phones?: string[] };
type Device = { ip: string; name: string; kind?: 'phone' | 'desktop' };
export function DeviceIcon({ phone = false }: { phone?: boolean }) {
  return <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" aria-hidden="true">
    {phone ? <><rect x="6" y="2" width="12" height="20" rx="3"/><path d="M10 5h4m-3 14h2"/></>
      : <><rect x="2" y="4" width="20" height="13" rx="2.5"/><path d="M12 17v4m-5 0h10"/></>}
  </svg>;
}
const short = (pin: string) => pin.slice(0, 16).toUpperCase().match(/.{4}/g)?.join(' ');
function machineSpecs(machine: Machine) {
  return [
    { icon: <CpuIcon />, label: '处理器', value: `${machine.arch} · ${machine.cores} 核` },
    { icon: <MemoryIcon />, label: '内存', value: `${machine.ram} MiB` },
    { icon: <DriveIcon />, label: '优先启动', value: ({ disk: '硬盘', cdrom: '光驱', floppy: '软驱' } as Record<string, string>)[machine.boot] || '默认' }
  ];
}

function Screen({ machine, close }: { machine: Machine; close: () => void }) {
  const [menu,setMenu]=useState(0);
  const [info, setInfo] = useState(false);
  const drawer = usePresence(info);
  const [scale, setScale] = useState<NoVncScaleMode>('fit');
  const [powerBusy, setPowerBusy] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [target,setTarget]=useState<FirmwareKey|null>(null);
  const [panel, setPanel] = useState<'share'|'snapshots'|null>(null);
  const [notice, setNotice] = useState('');
  const [mounting, setMounting] = useState(false);
  const dropdown = useRef<HTMLDivElement>(null);
  const id = machine.id;
  async function power(action: 'reset' | 'stop' | 'force') {
    setMenu(0);
    const label = { reset: '重启', stop: '关机', force: '强制关机' }[action];
    if (powerBusy || !confirm(`确认对远程虚拟机“${machine.title}”执行${label}？未保存的内容可能丢失。`)) return;
    setPowerBusy(true);
    try {
      await link(action, { id });
      if (action === 'force') close();
      else setNotice(`已发送${label}请求`);
    } catch { setNotice(`${label}失败，请检查远端虚拟机状态。`); }
    finally { setPowerBusy(false); rfb.current?.focus(); }
  }
  function dismissInfo() { setInfo(false); rfb.current?.focus(); }
  useEffect(() => {
    if (!menu && !info) return;
    const dismiss = (event: PointerEvent) => {
      if (!dropdown.current?.contains(event.target as Node)) setMenu(0);
    };
    const escape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      event.preventDefault(); event.stopPropagation(); setMenu(0); dismissInfo();
    };
    document.addEventListener('pointerdown', dismiss, true);
    document.addEventListener('keydown', escape, true);
    return () => {
      document.removeEventListener('pointerdown', dismiss, true);
      document.removeEventListener('keydown', escape, true);
    };
  }, [menu, info]);
  useEffect(() => {
    if (!notice) return;
    const timer = setTimeout(() => setNotice(''), 5500);
    return () => clearTimeout(timer);
  }, [notice]);
  async function mountTools(os: 'windows'|'linux') {
    setMenu(0); setNotice(''); setMounting(true);
    try {
      await link('tools', { id, os });
      setNotice(os === 'windows' ? '已挂载增强光盘，请在 Windows 中运行 setup.exe' : '已挂载 Linux 增强光盘');
    } catch { setNotice('增强光盘挂载失败，请检查远端虚拟机和光驱。'); }
    finally { setMounting(false); rfb.current?.focus(); }
  }
  const t=useT();
  const view = useRef<HTMLDivElement>(null);
  const [state, setState] = useState('正在连接…');
  const rfb = useRef<RFB | null>(null);
  const player = useRef<RemoteAudio | null>(null);
  const [liveStats, setLiveStats] = useState(false);
  const [audio, setAudio] = useState<'ready'|'lost'|'unsupported'|'off'|'waiting'>('waiting');
  const [muted, setMuted] = useState(false);
  const [cursor, setCursor] = useState(false);
  useEffect(() => {
    let alive = true;
    setCursor(false);
    setAudio('waiting');
    setMuted(false);
    const sound = player.current = new RemoteAudio(() => {
      if (alive) setNotice('电脑无法播放声音，请检查系统音频输出设备。');
    });
    const channel = {
      readyState: 0,
      protocol: 'binary',
      binaryType: 'arraybuffer',
      onerror: () => {},
      onopen: () => {},
      onclose: (_e: unknown) => {},
      onmessage: (_e: { data: ArrayBuffer }) => {},
      send: (bytes: Uint8Array) => {
        void link('input', {
          data: btoa(Array.from(new Uint8Array(bytes), (n) => String.fromCharCode(n)).join(''))
        }).catch(() => setState('输入已断开'));
      },
      close: () => {
        if (channel.readyState < 2) {
          channel.readyState = 3;
          sound.close();
          void link('close').catch(() => {});
        }
      }
    };
    function frame(s: string) {
      if (!alive) return;
      if (s === 'open') {
        channel.readyState = 1;
        channel.onopen();
      } else if (!s) {
        channel.readyState = 3;
        sound.close();
        channel.onclose({ code: 1000, reason: '' });
        setState('连接已结束');
      } else channel.onmessage({ data: Uint8Array.from(atob(s), (c) => c.charCodeAt(0)).buffer });
    }
    const off = window.sanakaLink?.subscribe(frame);
    const offAudio = window.sanakaLink?.subscribeAudio?.(value => {
      if (!alive || channel.readyState !== 1) return;
      if (typeof value !== 'string') return sound.push(value);
      setAudio(value);
      if (value === 'ready') sound.start();
      else sound.close();
      if (value === 'lost') setNotice('声音连接已断开，请重新进入控制台。');
      if (value === 'unsupported') setNotice('远端未提供音频。若连接的是手机，请更新手机端 Sanaka。');
    });
    document.addEventListener('pointerdown', sound.resume, true);
    document.addEventListener('keydown', sound.resume, true);
    const client = (rfb.current = new RFB(view.current!, channel, { shared: true }));
    observeGuestCursor(client, visible => { if (alive) setCursor(visible); });
    client.scaleViewport = true;
    client.background = getComputedStyle(document.documentElement).getPropertyValue('--console-surface').trim() || '#1c1724';
    client.compressionLevel = 3;
    client.qualityLevel = 6;
    client.addEventListener('connect', () => {
      if (alive) { setState(''); client.focus(); }
    });
    client.addEventListener('disconnect', () => { if (alive) setState('连接已结束'); });
    const timer = setTimeout(
      () => void link('screen', { id: machine.id }).catch(() => setState('无法打开，需运行内置 VNC 控制台')),
      0
    );
    return () => {
      alive = false;
      clearTimeout(timer);
      off?.();
      offAudio?.();
      document.removeEventListener('pointerdown', sound.resume, true);
      document.removeEventListener('keydown', sound.resume, true);
      player.current = null;
      sound.close();
      rfb.current = null;
      client.disconnect();
      channel.close();
    };
  }, [machine.id, attempt]);
  useEffect(() => {
    const client = rfb.current, target = view.current;
    if (!client || !target || state) return;
    const resize = () => scaleGuestDisplay(target, client, scale);
    resize();
    const observer = new ResizeObserver(resize);
    observer.observe(target);
    const dimensions = new MutationObserver(resize);
    const canvas = target.querySelector('canvas');
    if (canvas) dimensions.observe(canvas, { attributeFilter: ['width', 'height'] });
    return () => { observer.disconnect(); dimensions.disconnect(); };
  }, [scale, state, attempt]);
  const connecting = state === '正在连接…';
  return (
    <div className="app-shell app-shell--desktop app-shell--console remote-console">
      <div className="page page--console">
      <div className="remote-console-bar">
        <div className="app-dragbar app-dragbar--full" aria-hidden="true" />
        <ConsoleTopbar machineTitle={machine.title} handleBack={close} showInfo={()=>setInfo(true)}
          status={connecting ? 'starting' : state ? 'stopped' : 'running'} scaleMode={scale}
          setScaleMode={value=>{ setScale(value); rfb.current?.focus(); }}>
        <div className="console-dropdown" ref={dropdown}>
          <button className="console-topbar__btn" title={t('console.more')} aria-label={t('console.more')} aria-haspopup="menu" aria-expanded={!!menu} onClick={()=>setMenu(menu?0:1)}><MoreIcon/></button>
          {!!menu && <div className="console-dropdown__menu bios-popup" key={menu} role="menu">
            {menu===1 ? <>
              {machine.biosMenu && <button className="console-dropdown__item" role="menuitem" onClick={()=>setMenu(2)}><CpuIcon />{t('console.bios.f2')}<ChevronIcon /></button>}
              {machine.consoleActions && <>
                <button className="console-dropdown__item" role="menuitem" onClick={()=>{setMenu(0);setPanel('share');}}><FolderIcon />文件共享</button>
                <button className="console-dropdown__item" role="menuitem" onClick={()=>{setMenu(0);setPanel('snapshots');}}><ScreenIcon />{t('console.snapshots.title')}</button>
                <button className="console-dropdown__item" role="menuitem" disabled={mounting} onClick={()=>setMenu(3)}><OpticalDiscIcon />安装 Sanaka 增强功能程序<ChevronIcon /></button>
              </>}
              <LiveStatsToggle checked={liveStats} toggle={()=>{setLiveStats(v=>!v);setMenu(0);rfb.current?.focus();}}/>
              {audio !== 'waiting' && <button className="console-dropdown__item" role="menuitem" disabled={audio !== 'ready' || !!state}
                onClick={()=>{player.current?.setMuted(!muted);setMuted(!muted);setMenu(0);rfb.current?.focus();}}>
                <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <path d="M3 9h4l5-4v14l-5-4H3z"/><path d={muted || audio !== 'ready' ? 'M16 9l6 6m0-6-6 6' : 'M16 9q3 3 0 6m3-9q6 6 0 12'}/>
                </svg>
                {audio==='off' ? '虚拟机未启用声音' : audio==='unsupported' ? '远端未提供音频' : audio==='lost' ? '声音连接已断开' : muted ? '开启电脑声音' : '电脑静音'}
              </button>}
              <button className="console-dropdown__item" role="menuitem" disabled={!!state} onClick={()=>{setMenu(0);rfb.current?.sendKey(0xff1b,'Escape');rfb.current?.focus();}}><KeyboardIcon />Esc</button>
              <button className="console-dropdown__item" role="menuitem" disabled={!!state} onClick={()=>{setMenu(0);rfb.current?.sendCtrlAltDel();rfb.current?.focus();}}><KeyboardIcon />Ctrl + Alt + Del</button>
              <button className="console-dropdown__item" role="menuitem" disabled={powerBusy || !!state} onClick={()=>void power('force')}><PowerIcon />强制关机</button>
            </> : <>
              {menu===2 ? <BiosChoices select={key=>{setMenu(0);setTarget(key);}}/> : <>
                <button className="console-dropdown__item" role="menuitem" onClick={()=>void mountTools('windows')}>Windows</button>
                <button className="console-dropdown__item" role="menuitem" onClick={()=>void mountTools('linux')}>Linux</button>
              </>}
              <button className="console-dropdown__item" role="menuitem" onClick={()=>setMenu(1)}><ArrowLeftIcon />返回</button>
            </>}
          </div>}
          <BiosConfirm target={target} close={()=>setTarget(null)} restart={key=>link('bios',{id:machine.id,key})}/>
        </div>
        {document.fullscreenEnabled && <button className="console-topbar__btn" disabled={!!state} aria-label="全屏" title="全屏 (Esc)" onClick={() => {
          void view.current?.parentElement?.requestFullscreen().then(() => rfb.current?.focus()).catch(() => setNotice('无法进入全屏'));
        }}><svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" strokeWidth="2"><path d="M4 9V4h5m6 0h5v5m0 6v5h-5m-6 0H4v-5"/></svg></button>}
        <button className="console-topbar__btn" title={t('console.reset')} aria-label={t('console.reset')} disabled={powerBusy || !!state} onClick={()=>void power('reset')}><ResetIcon /></button>
        <button className="console-topbar__btn console-topbar__btn--danger" title="关机" aria-label="关机" disabled={powerBusy || !!state} onClick={()=>void power('stop')}><PowerIcon /></button>
        </ConsoleTopbar>
        {window.sanakaLink?.windows && <WindowsCaption menu={false} />}
      </div>
      <div className="console-viewport">
        <BootHelp failure={machine.bootFailure}/>
        <div className="link-stage">
          <div ref={view} className={cursor ? 'link-view link-view--cursor' : 'link-view'} />
          <LiveStats open={liveStats && !state} client={rfb} remoteId={id}/>
        </div>
        {state && <div className="console-state remote-connection" role="status">
          {connecting && <div className="console-state__spinner"/>}
          <p className="console-state__text">{state}</p>
          {!connecting && <button className="button" onClick={()=>{setState('正在连接…');setAttempt(n=>n+1);}}>重新连接</button>}
        </div>}
      </div>
      {drawer.mounted && <div className={'console-drawer-backdrop' + (drawer.visible ? ' console-drawer-backdrop--visible' : '')} onClick={dismissInfo}>
        <aside className={'console-drawer' + (drawer.visible ? ' console-drawer--visible' : '')} role="dialog" aria-label={t('console.infoTitle')} onClick={event=>event.stopPropagation()}>
          <div className="console-drawer__header"><h2 className="console-drawer__title">{t('console.infoTitle')}</h2>
            <button autoFocus className="console-drawer__close" aria-label={t('app.close')} onClick={dismissInfo}><DisconnectIcon /></button>
          </div>
          <div className="console-drawer__body spec-list">
            {[{icon:<ScreenIcon/>,label:'远程虚拟机',value:machine.title},...machineSpecs(machine),{icon:<DeviceIcon/>,label:'连接',value:state || 'Remote · VNC'}].map(row=>
              <div className="spec-row" key={row.label}><span className="spec-row__label"><span className="spec-row__icon">{row.icon}</span>{row.label}</span><span className="spec-row__value">{row.value}</span></div>)}
          </div>
        </aside>
      </div>}
      {panel==='share' && <SharePanel remote id={id} close={()=>setPanel(null)}/>}
      {panel==='snapshots' && <Snapshots machineId={id} close={()=>setPanel(null)}
        request={({operation,tag})=>link('snapshot',{id,operation,tag})}/>}
      {(mounting || notice) && <div className="remote-console-notice" role="status">{mounting ? '正在挂载增强光盘…' : notice}</div>}
      </div>
    </div>
  );
}
function Guide({ done }: { done: () => void }) {
  const [hide, setHide] = useState(localStorage.getItem('remote.guide') === 'off');
  return (
    <>
      <svg
        className="link-art"
        viewBox="0 0 300 108"
        fill="none"
        stroke="currentColor"
        strokeWidth="3"
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden="true"
      >
        <rect x="34" y="22" width="101" height="64" rx="10" />
        <path d="M76 87v9m16-9v9M63 96h42" />
        <rect x="211" y="12" width="49" height="84" rx="10" />
        <path d="M231 88h9" />
        <path strokeDasharray="4 8" d="M146 53h53" />
        <circle cx="147" cy="53" r="4" fill="currentColor" className="link-dot" />
        <path className="link-check" d="m224 51 9 10 15-18M69 51l11 11 20-22" />
      </svg>
      <h2>连接附近的设备</h2>
      <ol>
        <li>两台设备连接同一局域网。在运行虚拟机的设备上打开「更多 → Remote」，设密码并开启共享。</li>
        <li>在另一台设备上轻点设备名称，核对两边的指纹，再输入密码。</li>
        <li>对方设备允许连接后，点选虚拟机即可开机或进入控制台。关机后可修改配置。</li>
      </ol>
      <div className="link-row">
        <label>
          <input
            type="checkbox"
            checked={hide}
            onChange={(e) => {
              setHide(e.target.checked);
              localStorage.setItem('remote.guide', e.target.checked ? 'off' : 'on');
            }}
          />{' '}
          不再自动显示
        </label>
        <button
          className="accent"
          onClick={() => {
            localStorage.setItem('remote.guide', hide ? 'off' : 'on');
            done();
          }}
        >
          开始使用
        </button>
      </div>
    </>
  );
}
export function RemotePanel({ close }: { close: () => void }) {
  const t = useT();
  const [guide, setGuide] = useState(localStorage.getItem('remote.guide') !== 'off');
  const [devices, setDevices] = useState<Device[]>([]),
    [host, setHost] = useState<Host | null>(null);
  const [ip, setIp] = useState(''),
    [pin, setPin] = useState(''),
    [password, setPassword] = useState(''),
    [secret, setSecret] = useState('');
  const [items, setItems] = useState<Machine[] | null>(null),
    [edit, setEdit] = useState<Machine | null>(null),
    [screen, setScreen] = useState<Machine | null>(null);
  const [busy, setBusy] = useState(''),
    [error, setError] = useState('');
  async function run(label: string, fn: () => Promise<void>) {
    setBusy(label);
    setError('');
    try {
      await fn();
    } catch (e) {
      setError(String(e).replace(/^.*Error: /, ''));
    } finally {
      setBusy('');
    }
  }
  const [selected, select] = useState('');
  const machine = items?.find(item => item.id === selected);
  const [scanning, setScanning] = useState(false);
  const [retry, rescan] = useState(0);
  const [scanError, setScanError] = useState('');
  const [recent, setRecent] = useState(() => localStorage.getItem('remote.lastDevice') || '');
  const browsing = !guide && !pin && !items && !busy;
  useEffect(() => {
    if (!browsing) return;
    let active = true;
    let timer: ReturnType<typeof setTimeout>;
    async function scan() {
      if (!active || document.hidden) return;
      setScanning(true);
      try {
        const found = await link<Device[]>('discover');
        if (active) { setDevices(found); setScanError(''); }
      } catch {
        if (active) setScanError('查找失败，请检查局域网连接。仍可手动输入地址。');
      } finally {
        if (active) { setScanning(false); timer = setTimeout(scan, 4200); }
      }
    }
    const resume = () => { if (!document.hidden) rescan(n => n+1); };
    timer = setTimeout(scan, 0);
    document.addEventListener('visibilitychange', resume);
    return () => { active = false; clearTimeout(timer); document.removeEventListener('visibilitychange', resume); };
  }, [browsing, retry]);
  const probe = (addr: string) =>
    run('读取指纹…', async () => {
      setPin(await link<string>('probe', { ip: addr }));
      setIp(addr);
    });
  const generation = useRef(0);
  useEffect(() => {
    const id=screen?.id;
    if(!id || !screen?.biosMenu) return;
    let active=true;
    let timer: ReturnType<typeof setTimeout>;
    const update=async()=>{
      try {
        const entry=(await link<Machine[]>('list')).find(m=>m.id===id);
        if(active && entry)setScreen(old=>old?.id===id && old.bootFailure!==entry.bootFailure?entry:old);
      } catch { /* The console owns disconnect handling. */ }
      if(active)timer=setTimeout(update,2500);
    };
    timer=setTimeout(update,1000);
    return ()=>{active=false;clearTimeout(timer);};
  },[screen?.id,screen?.biosMenu]);
  async function refresh(openFirst = false) {
    const n = ++generation.current;
    const result = await link<Machine[]>('list');
    if (n === generation.current) {
      setItems(result);
      if (openFirst && !android && result.length) select(result[0].id);
      setError(previous => previous === '连接已断开，请重新连接' ? '' : previous);
    }
  }
  useEffect(() => {
    const check = () =>
      void link<Host | null>('status')
        .then(setHost)
        .catch(() => {});
    check();
    const timer = setInterval(check, 4000);
    return () => clearInterval(timer);
  }, []);
  useEffect(() => {
    if (!items || screen || edit || busy) return;
    let active = true;
    let timer: ReturnType<typeof setTimeout>;
    const poll = async () => {
      try { await refresh(); }
      catch { if (active) { setError('连接已断开，请重新连接'); timer = setTimeout(poll, 4000); } }
    };
    timer = setTimeout(poll, 3000);
    return () => { active = false; clearTimeout(timer); };
  }, [items, screen, edit, busy]);
  const leave = () => {
    generation.current++;
    if (items) void link('leave').catch(() => {});
    setItems(null);
    select('');
    setPin('');
    setPassword('');
    setError('');
  };
  function back() {
    if (busy && !guide) return;
    if (screen) { setScreen(null); void refresh().catch(()=>setError('连接已断开，请重新连接')); }
    else if (edit) setEdit(null);
    else if (guide) setGuide(false);
    else if (machine) select('');
    else {
      leave();
      close();
    }
  }
  if (screen && android) return createPortal(
    <AndroidConsole remote={{ id: screen.id, title: screen.title, consoleActions: screen.consoleActions, biosMenu:screen.biosMenu, bootFailure:screen.bootFailure,
      leave: (reason) => {
        setScreen(null);
        if (reason) setError(reason);
        void refresh().catch(() => setError('连接已断开，请重新连接'));
      },
      power: async action => { await link(action, { id: screen.id }); if (action === 'force') setScreen(null); }
    }} />, document.body);
  const activeDevice = devices.find(d => d.ip === ip);
  function openMachine(m: Machine) {
    setError('');
    if (m.status === 'running') setScreen(m);
    else if (m.status === 'stopped') void run('正在开机…', async () => {
      await link('start', {id:m.id});
      await refresh();
    });
  }
  if (items && !screen && !edit && !guide && !android) {
    const running = machine?.status === 'running';
    const stopped = machine?.status === 'stopped';
    const choose = (id: string) => { select(id); setError(''); };
    const changePower = (action: 'stop'|'reset') => {
      if (!machine || !confirm(`确认${action==='stop'?'关机':'重启'} ${machine.title}？未保存的内容可能丢失。`)) return;
      void run('操作中…', async()=>{await link(action, {id:machine.id}); await refresh();});
    };
    return <Sheet close={back} workspace>
      <div className="app-shell app-shell--desktop remote-library remote-desktop">
        <div className="app-shell__window">
          <div className="app-dragbar app-dragbar--sidebar" aria-hidden="true" />
          {window.sanakaLink?.windows && <WindowsCaption menu={false}/>}
          <div className="app-shell__surface">
            <aside className="app-sidebar">
              <button className="workspace-brand" onClick={()=>choose('')} aria-label="返回远程虚拟机列表">
                <img className="workspace-brand__logo" src={logoUrl} alt="" />
                <span className="workspace-brand__text"><strong>Sanaka</strong><small>Remote</small></span>
              </button>
              <div className="workspace-sidebar__section">
                <button className={'workspace-sidebar__create'+(!machine?' workspace-sidebar__create--active':'')} title={ip} onClick={()=>choose('')}>
                  <span className="workspace-sidebar__icon"><DeviceIcon phone={activeDevice?.kind==='phone'} /></span>
                  <span className="workspace-sidebar__text">{activeDevice?.name || ip}</span>
                </button>
              </div>
              <div className="workspace-sidebar__section workspace-sidebar__section--machines">
                <div className="workspace-sidebar__label">{t('home.recentMachines')}</div>
                <nav className="workspace-sidebar__list" aria-label={t('home.recentMachines')}>
                  {items.map(m=><button key={m.id} disabled={!!busy} title={m.title} onClick={()=>choose(m.id)}
                    className={'workspace-sidebar__item'+(m.id===selected?' workspace-sidebar__item--active':'')}>
                    <span className="workspace-sidebar__icon workspace-sidebar__icon--machine"><ScreenIcon /></span>
                    <span className="workspace-sidebar__item-copy"><strong>{m.title}</strong><small>{m.templateLabel || m.arch}</small>{m.author && <small>{m.author}</small>}</span>
                    <span className="workspace-sidebar__item-state" data-running={m.status==='running'}>{t(`common.states.${m.status}`)}</span>
                  </button>)}
                </nav>
              </div>
              <div className="workspace-sidebar__section workspace-sidebar__section--footer">
                <button className="workspace-sidebar__utility" disabled={!!busy} onClick={leave} title="断开连接">
                  <span className="workspace-sidebar__icon"><DisconnectIcon /></span><span className="workspace-sidebar__text">断开连接</span>
                </button>
                <button className="workspace-sidebar__utility" disabled={!!busy} onClick={()=>{leave();close();}} title="返回本地">
                  <span className="workspace-sidebar__icon"><HomeIcon /></span><span className="workspace-sidebar__text">返回本地</span>
                </button>
              </div>
            </aside>
            <main className="app-shell__content" key={machine?.id || 'list'}>
              <div className="remote-actions">
                <button className="icon-button" title={machine?'返回列表':'返回本地'} aria-label={machine?'返回列表':'返回本地'} disabled={!!busy} onClick={back}><ArrowLeftIcon /></button>
                <span>{activeDevice?.name || 'Remote'} · {ip}</span>
                <button className="icon-button" title="刷新" aria-label="刷新" disabled={!!busy} onClick={()=>void run('刷新中…',refresh)}><ResetIcon /></button>
              </div>
              {busy && <div className="remote-message" role="status">{busy}</div>}
              {error && <div className="warning-banner" role="alert">{error}</div>}
              {machine ? <div className="page page--details"><div className="details-container">
                <section className="details-preview-section">
                  <MachineVisual entry={{templateLabel:machine.templateLabel,status:'saved'}} className="details-preview"
                    imageClassName="details-preview__image" placeholderLabel={t('home.previewEmpty')} isRunning={running}
                    onPlayClick={!busy && (running || stopped) ? ()=>openMachine(machine) : undefined} />
                </section>
                <section className="details-header-section">
                  <div className="details-header-main"><h1 className="details-title">{machine.title}</h1>
                    <div className="details-meta-row"><p className="details-subtitle">{machine.templateLabel || machine.arch}</p>
                      <StatusChip tone={running?'success':undefined}>{t(`common.states.${machine.status}`)}</StatusChip>
                    </div>
                  </div>
                  <div className="details-header-actions">
                    {running ? <>
                      <button className="button button--secondary details-edit-button" disabled={!!busy} onClick={()=>changePower('reset')}><ResetIcon />重启</button>
                      <button className="button button--secondary details-edit-button" disabled={!!busy} onClick={()=>changePower('stop')}><PowerIcon />关机</button>
                    </> : <button className="button button--secondary details-edit-button" disabled={!!busy || !stopped} onClick={()=>setEdit(machine)}><EditIcon />{t('details.editConfig')}</button>}
                    <button className="button details-edit-button" disabled={!!busy || !(running || stopped)} onClick={()=>openMachine(machine)}>{running?<ScreenIcon/>:<PlayIcon/>}{running?'进入控制台':'开机'}</button>
                  </div>
                </section>
                <section className="details-config-section"><h2 className="details-section-title">{t('details.configuration')}</h2>
                  <div className="details-config-card">{machineSpecs(machine).map(row=><div key={row.label} className="details-config-item">
                    <span className="details-config-item__icon">{row.icon}</span>
                    <span className="details-config-item__copy"><span className="details-config-item__label">{row.label}</span><span className="details-config-item__value">{row.value}</span></span>
                  </div>)}</div>
                </section>
              </div></div> : <div className="machine-list">
                <div className="machine-list__header"><h1 className="machine-list__title">{t('home.recentMachines')}</h1><span className="machine-list__count">{items.length}</span></div>
                {!items.length && <div className="machine-list__empty">这台设备上没有最近使用或正在运行的虚拟机。</div>}
                <div className="machine-list__grid">{items.map(m=><MachineCard key={m.id} item={{...m,templateLabel:m.templateLabel||m.arch}} status={m.status} onClick={()=>choose(m.id)} />)}</div>
              </div>}
            </main>
          </div>
        </div>
      </div>
    </Sheet>;
  }
  if (items && !screen && !edit && !guide) return <Sheet close={back} full={android}>
    <div className="remote-library">
      <div className="remote-head">
        <button aria-label={machine ? '返回列表' : '断开并返回'} onClick={back} disabled={!!busy}>‹</button>
        <DeviceIcon phone={activeDevice?.kind === 'phone'} />
        <div><strong>{activeDevice?.name || ip}</strong><small>Remote · {activeDevice ? ip : '已连接'}</small></div>
        <button onClick={() => void run('刷新中…', refresh)} disabled={!!busy}>刷新</button>
        <button onClick={leave} disabled={!!busy}>断开</button>
      </div>
      {machine ? <div className="remote-detail" key={machine.id}>
        <div className="details-preview-section">
          <MachineVisual entry={{templateLabel:machine.templateLabel,status:'saved'}} className="details-preview"
            imageClassName="details-preview__image" placeholderLabel={t('home.previewEmpty')}
            isRunning={machine.status==='running'} onPlayClick={!busy && ['running','stopped'].includes(machine.status) ? ()=>openMachine(machine) : undefined} />
        </div>
        <h2>{machine.title}</h2>
        <p>{machine.templateLabel || machine.arch} · {machine.cores} 核 · {machine.ram} MiB</p>
        <div className="link-row">
          {machine.status==='running' ? <button className="accent" onClick={()=>openMachine(machine)}>进入控制台</button>
            : <button disabled={!!busy || machine.status !== 'stopped'} onClick={()=>setEdit(machine)}>修改配置</button>}
          {(machine.status==='running' ? ['reset','stop'] : machine.status==='stopped' ? ['start'] : []).map(action => {
            const title=action==='start'?'开机':action==='stop'?'关机':'重启';
            return <button className={action==='start'?'accent':''} disabled={!!busy} key={action} onClick={()=>{
              if(action==='start')return openMachine(machine);
              if(!confirm(`确认${title} ${machine.title}？未保存的内容可能丢失。`))return;
              void run('操作中…',async()=>{await link(action,{id:machine.id});await refresh();});
            }}>{title}</button>;
          })}
        </div>
      </div> : <div className="machine-list">
        <div className="machine-list__header">
          <h1 className="machine-list__title">{t('home.recentMachines')}</h1><span className="machine-list__count">{items.length}</span>
        </div>
        {!items.length && <p>这台设备上没有最近使用或正在运行的虚拟机。</p>}
        <div className="machine-list__grid">
          {items.map(m=><MachineCard key={m.id} item={{...m,templateLabel:m.templateLabel||m.arch}} status={m.status}
            onClick={()=>{select(m.id);setError('');}} />)}
        </div>
      </div>}
      {busy && <p role="status">{busy}</p>}
      {error && <p role="alert">{error}</p>}
    </div>
  </Sheet>;
  return (
    <Sheet close={back} workspace={!!screen}>
      {screen ? (
        <Screen machine={screen} close={back} />
      ) : (
        <>
          <div className="link-row">
            <h2 className="remote-heading"><DeviceIcon phone={android} /> Remote</h2>
            {!guide && <button onClick={() => setGuide(true)}>使用帮助</button>}
            <button aria-label="关闭" onClick={back} disabled={!!busy && !guide}>
              ×
            </button>
          </div>
          {guide ? (
            <Guide done={() => setGuide(false)} />
          ) : (
            <fieldset disabled={!!busy}>
              {edit ? (
                <>
                  <h3>{edit.title}</h3>
                  <label>
                    CPU 核心
                    <input
                      type="number"
                      min="1"
                      max="64"
                      inputMode="numeric"
                      value={edit.cores || ''}
                      onChange={(e) => setEdit({ ...edit, cores: +e.target.value })}
                    />
                  </label>
                  <label>
                    内存（MiB）
                    <input
                      type="number"
                      min="64"
                      max="262144"
                      inputMode="numeric"
                      value={edit.ram || ''}
                      onChange={(e) => setEdit({ ...edit, ram: +e.target.value })}
                    />
                  </label>
                  <label>
                    启动顺序
                    <select value={edit.boot} onChange={(e) => setEdit({ ...edit, boot: e.target.value })}>
                      {['none', 'disk', 'cdrom', 'floppy'].map((k, i) => (
                        <option key={k} value={k}>
                          {['默认', '硬盘', '光驱', '软驱'][i]}
                        </option>
                      ))}
                    </select>
                  </label>
                  <div className="link-row">
                    <button onClick={back}>取消</button>
                    <button
                      disabled={!Number.isInteger(edit.cores)||edit.cores<1||edit.cores>64||!Number.isInteger(edit.ram)||edit.ram<64||edit.ram>262144}
                      className="accent"
                      onClick={() =>
                        void run('保存中…', async () => {
                          await link('edit', edit);
                          setEdit(null);
                          await refresh();
                        })
                      }
                    >
                      保存
                    </button>
                  </div>
                </>
              ) : pin ? (
                <>
                  <h3>{ip}</h3>
                  <p>确认此指纹与对方设备上显示的一致后，再输入密码。</p>
                  <code>{short(pin)}</code>
                  <input
                    type="password"
                    placeholder="连接密码"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                  />
                  <div className="link-row">
                    <button onClick={leave}>上一步</button>
                    <button
                      className="accent"
                      disabled={!password}
                      onClick={() =>
                        void run('请在对方设备上允许连接…', async () => {
                          setPassword('');
                          await link('pair', { pin, password, kind: android ? 'phone' : 'desktop' });
                          setRecent(ip);
                          try { localStorage.setItem('remote.lastDevice',ip); } catch { /* Storage is optional. */ }
                          setItems([]);
                          await refresh(true);
                        })
                      }
                    >
                      指纹一致，连接
                    </button>
                  </div>
                </>
              ) : (
                <>
                  <div className="remote-radar" data-scanning={scanning}>
                    <div className="remote-orbit"><DeviceIcon phone={android} /></div>
                    <div><h3>附近的设备</h3><small role="status">{scanning ? '正在查找…' : `已发现 ${devices.length} 台设备`}</small></div>
                    <button disabled={scanning} onClick={()=>rescan(n=>n+1)}>重新查找</button>
                  </div>
                  {devices.map((d) => (
                    <button key={d.ip} className="link-device" onClick={() => void probe(d.ip)}>
                      <DeviceIcon phone={d.kind==='phone'}/><span>{d.name}<small>{d.ip}</small></span>›
                    </button>
                  ))}
                  {recent && !devices.some(d=>d.ip===recent) && <button className="link-device" onClick={()=>void probe(recent)}>
                    <DeviceIcon /><span>上次连接的设备<small>{recent} · 未确认在线</small></span>›
                  </button>}
                  {scanError && <p role="alert">{scanError}</p>}
                  {!devices.length && !busy && !scanError && (
                    <p>请确认对方设备已开启共享，且两台设备在同一局域网。也可手动输入地址。</p>
                  )}
                  <div className="link-row">
                    <input
                      placeholder="设备的局域网 IPv4 地址"
                      value={ip}
                      onChange={(e) => setIp(e.target.value.trim())}
                    />
                    <button disabled={!ip} onClick={() => void probe(ip)}>
                      下一步
                    </button>
                  </div>
                    <section>
                      <h3 className="remote-heading"><DeviceIcon phone={android}/>共享这台设备</h3>
                      {android && <p>允许同一局域网的电脑或手机管理这里的虚拟机。请保持 Sanaka 打开，切到后台时系统可能暂停连接。</p>}
                      {host ? (
                        <>
                          <p>
                            {host.addresses.join(' · ')}　已连接 {host.clients.length} 台
                          </p>
                          <code>{short(host.pin)}</code>
                          {host.clients.map((addr, i) => <p className="remote-heading" key={`${addr}-${i}`}>
                            <DeviceIcon phone={host.phones?.includes(addr)} />{addr}
                          </p>)}
                          <button
                            onClick={() =>
                              void run('关闭中…', async () => {
                                await link('stopHost');
                                setHost(null);
                              })
                            }
                          >
                            关闭共享并断开所有设备
                          </button>
                        </>
                      ) : (
                        <>
                          <p>仅在可信局域网开启。每台设备均需本机确认，授权最长 8 小时。</p>
                          <div className="link-row">
                            <input
                              type="password"
                              autoComplete="new-password"
                              maxLength={128}
                              placeholder="设置密码（至少 8 位）"
                              value={secret}
                              onChange={(e) => setSecret(e.target.value)}
                            />
                            <button
                              className="accent"
                              disabled={secret.trim().length < 8}
                              onClick={() =>
                                void run('开启中…', async () => {
                                  setSecret('');
                                  setHost(await link<Host>('host', { password: secret }));
                                })
                              }
                            >
                              开启共享
                            </button>
                          </div>
                        </>
                      )}
                    </section>
                </>
              )}
              {busy && <p role="status">{busy}</p>}
              {error && <p role="alert">{error}</p>}
            </fieldset>
          )}
        </>
      )}
    </Sheet>
  );
}
export function MobileMore() {
  const [folder, setFolder] = useState(false);
  const [menu, setMenu] = useState(false),
    [remote, setRemote] = useState(false);
  return (
    <div className="link-more">
      <button aria-label="更多" onClick={() => setMenu(!menu)}>
        <MoreIcon />
      </button>
      {menu && (
        <>
          <div className="link-dismiss" onClick={() => setMenu(false)} />
          <div className="link-menu">
            <button onClick={() => { setMenu(false); setFolder(true); }}><FolderIcon />共享文件夹</button>
            <button onClick={() => { setMenu(false); setRemote(true); }}>
              <DeviceIcon phone />Remote
            </button>
          </div>
        </>
      )}
      {remote && <RemotePanel close={() => setRemote(false)} />}
      {folder && <Sheet close={() => setFolder(false)}>
        <div className="link-row"><h2>手机共享文件夹</h2><button aria-label="关闭" onClick={() => setFolder(false)}>×</button></div>
        <section><AndroidSharedFiles /></section>
        <p>要连接虚拟机，请在虚拟机控制台的「更多」中打开「文件共享」，再点「开启共享」。</p>
      </Sheet>}
    </div>
  );
}
