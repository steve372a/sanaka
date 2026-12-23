import { useEffect, useRef, useState } from 'react';
import { android } from '../android/platform';
import { AndroidSharedFiles } from '../android/SharedFiles';
import { Sheet, link } from './LinkSheet';

type Share = { name: string; readonly: boolean; drive: string; state?: 'idle'|'busy'|'offline'|'detaching' };
type Transfer = { clipboard: boolean; connected: boolean };
function DiskWarning({cancel,retry,accept,busy}: {cancel:()=>void;retry:()=>void;accept:()=>void;busy:boolean}) {
  const [seconds,setSeconds] = useState(3);
  useEffect(() => {
    const timers = [1,2,3].map(second => setTimeout(() => setSeconds(3-second), second * 1000));
    return () => timers.forEach(clearTimeout);
  }, []);
  return <Sheet close={cancel}>
    <div className="share-warning">
      <h2>无法使用实时共享</h2>
      <p>虚拟机未安装 Sanaka 增强功能，无法使用实时共享文件。虽然仍然能使用文件共享功能，但将采用虚拟磁盘的方式，这会导致一部分<strong>意想不到</strong>的事情发生，包括但不限于：</p>
      <ul>
        <li>限制最大文件大小 4 GB。</li>
        <li>在设备新增的文件虚拟机不能立刻显示。</li>
        <li>虚拟机复制到磁盘的文件不能在设备立刻显示，必须关机。</li>
        <li>可能会损失文件。</li>
      </ul>
      <p>如果你认为以上问题不影响你的使用，则可启用“虚拟磁盘共享”模式，否则请先安装 Sanaka 增强功能。</p>
      <p className="share-warning__risk"><svg aria-label="注意" viewBox="0 0 24 24" width="21" height="21" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M12 3 1.5 21h21ZM12 9v5m0 3h.01"/></svg><span>Sanaka不保证使用该模式的文件是安全的，使用该模式所造成的后果，Sanaka软件以及Sanakaprix和其他开发者们不为此承担责任。</span></p>
      <div className="share-warning__actions">
        <button type="button" onClick={cancel}>取消</button>
        <button type="button" disabled={busy} onClick={retry}>再次尝试</button>
        <button type="button" className="accent" disabled={busy || seconds > 0} onClick={accept}>启用虚拟磁盘共享{seconds > 0 && <span aria-hidden="true"> ({seconds}s)</span>}</button>
      </div>
    </div>
  </Sheet>;
}
export function SharePanel({
  id,
  close,
  remote = false,
  type
}: {
  id: string;
  close: () => void;
  remote?: boolean;
  type?: (text: string) => void;
}) {
  const [share, setShare] = useState<Share | null>(null),
    [ro, setRo] = useState(false),
    [busy, setBusy] = useState(false),
    [error, setError] = useState('');
  const [transfer, setTransfer] = useState<Transfer | null>(null);
  const [warning,setWarning] = useState(0);
  const [disconnecting,setDisconnecting] = useState(false);
  const attempt = useRef(0);
  const localTransfers = !remote && !!type && !!window.sanakaLink;
  const folder = (operation: string) => remote
    ? link<Share | null>('folder', { id, operation, readonly: ro })
    : link<Share | null>(operation, { id, readonly: ro });
  async function change(action: string) {
    const request = ++attempt.current;
    setBusy(true);
    setDisconnecting(action==='shareStop');
    setError('');
    try {
      if (action.startsWith('files')) setTransfer(await link<Transfer | null>(action, { id }));
      else {
        let updated = await folder(action);
        if (request !== attempt.current) return;
        if (updated?.drive === 'ready') {
          setWarning(0);
          updated = await folder('shareLive');
        }
        if (request !== attempt.current) return;
        if (updated?.drive === 'unavailable') { setWarning(request); return; }
        setWarning(0);
        setShare(updated);
      }
    } catch (e) {
      if (action==='shareStop' && request===attempt.current) {
        const current=await folder('shareStatus').catch(()=>share);
        if(request===attempt.current)setShare(current);
      }
      if (request === attempt.current) { setWarning(0); setError(String(e).replace(/^.*Error: /, '')); }
    } finally {
      if (request === attempt.current) { setBusy(false); setDisconnecting(false); }
    }
  }
  useEffect(() => {
    setWarning(0);
    void change('shareStatus');
    if (!localTransfers) return () => { attempt.current++; };
    const check = () =>
      void link<Transfer | null>('filesStatus', { id })
        .then(setTransfer)
        .catch(() => {});
    check();
    const timer = setInterval(check, 1500);
    return () => { attempt.current++; clearInterval(timer); };
  }, [id, localTransfers]);
  useEffect(() => {
    if (busy || !share) return;
    let stopped = false;
    let timer: ReturnType<typeof setTimeout>;
    const refresh = async () => {
      try {
        const current = await folder('shareStatus');
        if (!stopped) {
          setShare(current);
          setError((message) => message.startsWith('无法获取共享盘状态') ? '' : message);
        }
      } catch {
        if (!stopped) setError('无法获取共享盘状态，正在重试。');
      }
      if (!stopped) timer = setTimeout(refresh, 1000);
    };
    timer = setTimeout(refresh, 1000);
    return () => { stopped = true; clearTimeout(timer); };
  }, [id, !!share, busy, remote]);
  if (warning) return <DiskWarning key={warning} busy={busy}
    cancel={() => { attempt.current++; setWarning(0); setBusy(false); }}
    retry={() => void change('shareProbe')}
    accept={() => { setWarning(0); void change('shareDisk'); }} />;
  return (
    <Sheet close={close}>
      <div className="link-row">
        <h2>{localTransfers ? '文件共享与双向拖拽' : '文件共享'}</h2>
        <button aria-label="关闭" onClick={close}>
          ×
        </button>
      </div>
      {!share && <p>先连接 Sanaka 增强功能，确认可用后再开启实时共享。</p>}
      <fieldset disabled={busy}>
        <section>
          <h3>共享文件夹</h3>
          {remote ? <p>共享目录位于运行虚拟机的设备上。开启共享后，请在对方设备上选择文件夹。</p> : android && (!share || share.drive!=='usb') && <AndroidSharedFiles />}
          {share ? (
            <>
              <p>
                {share.name} · {share.readonly ? '只读' : '可读写'}
              </p>
              <div className="share-drive" role="status">
                <svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round" aria-hidden="true">
                  <rect x="2" y="12" width="20" height="8" rx="2.5" />
                  <path d="m2.2 14 3.5-8.5A2.5 2.5 0 0 1 8 4h8a2.5 2.5 0 0 1 2.3 1.5l3.5 8.5M6 16h2m2 0h2" />
                </svg>
                <strong>{disconnecting || share.state==='detaching' ? '正在同步并断开共享…' : share.drive === 'usb' ? '已接入 SANAKA U 盘' : share.state === 'offline' ? `实时共享已中断 · ${share.drive}` : `实时共享 · ${share.drive} · ${share.state === 'busy' ? '正在同步…' : '已同步'}`}</strong>
              </div>
              {share.state === 'offline' ? <p role="alert">请检查两端文件。虚拟机中的副本保留在 %TEMP% 下的 Sanaka- 目录。请先断开，再重新连接。</p> : share.drive === 'usb' ? <p>请先在虚拟机中安全弹出 U 盘，再断开。{!share.readonly && '断开或关机时会同步改动。'}重新接入后可看到宿主机新增的文件。</p> :
                <p>在虚拟机的“我的电脑”中打开 {share.drive}。{share.readonly ? '只同步设备上的更改。' : '文件保存后自动双向同步，删除也会同步。'}断开前请等待文件传输完成。</p>}
              <button disabled={share.state==='detaching'} onClick={() => void change('shareStop')}>{share.state==='offline'?'重试断开':'断开共享'}</button>
            </>
          ) : (
            <>
              <p>默认可写，修改和删除会双向同步。{!android && '建议单独使用一个交换目录。'}</p>
              <div className="link-row">
                <label>
                  <input type="checkbox" checked={ro} onChange={(e) => setRo(e.target.checked)} /> 只读
                </label>
                <button className="accent" onClick={() => void change('shareProbe')}>
                  开启共享
                </button>
              </div>
            </>
          )}
        </section>
        {localTransfers && (
          <section>
            <h3>双向拖拽</h3>
            <p>将文件或文件夹直接拖到另一端的桌面或文件管理器。按 Esc 取消，无需开启共享盘。</p>
            {transfer ? (
              <>
                <p role="status">{transfer.connected ? '双向拖拽已连接' : '等待连接。请在虚拟机中安装新版 Sanaka 增强功能，登录 Windows 并确认网卡可用。'}</p>
                {window.sanakaLink?.windows && <p>{transfer.clipboard ? '共享剪贴板已开启，虚拟机中复制的文件将传到本机临时目录并更新剪贴板。' : '共享剪贴板已关闭，仍可双向拖放。'}</p>}
                <button onClick={() => void change('filesStop')}>暂停文件传输</button>
              </>
            ) : (
              <><p>双向拖拽需要用户网络。更改网络配置后，请将虚拟机关机再开机。</p>
              <button className="accent" onClick={() => void change('filesStart')}>开启文件传输</button></>
            )}
          </section>
        )}
      </fieldset>
      {busy && !disconnecting && <p>正在准备…</p>}
      {error && <p role="alert">{error}</p>}
    </Sheet>
  );
}
