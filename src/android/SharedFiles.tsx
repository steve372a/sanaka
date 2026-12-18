import { useEffect, useState } from 'react';
import { native } from './platform';

export function FolderIcon() {
  return <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round" aria-hidden="true">
    <path d="M2 7V6a2 2 0 0 1 2-2h5l2.5 3H20a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2ZM2 10h20" />
  </svg>;
}

export function AndroidSharedFiles() {
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  useEffect(() => {
    const update = (e: Event) => setMessage((e as CustomEvent<string>).detail);
    window.addEventListener('android:shareProgress', update);
    return () => window.removeEventListener('android:shareProgress', update);
  }, []);
  async function action(name: 'addSharedFiles' | 'openSharedFiles' | 'copySharedLocation') {
    setBusy(true);
    setMessage('');
    try {
      const result = await native(name);
      if (name === 'addSharedFiles') setMessage(result);
      if (name === 'copySharedLocation') setMessage('已复制打开位置');
    } catch (e) {
      setMessage(e instanceof Error ? e.message : '操作未完成，请重试');
    } finally {
      setBusy(false);
    }
  }
  return <div className="phone-share">
    <button className="phone-share-location" aria-label="复制位置，系统文件，侧边栏，Sanaka" disabled={busy} onClick={() => void action('copySharedLocation')}>
      <FolderIcon /><span>系统文件 › 侧边栏 › Sanaka</span>
      <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true">
        <rect x="8" y="8" width="12" height="14" rx="2" /><path d="M15 5V4a2 2 0 0 0-2-2H5a2 2 0 0 0-2 2v11a2 2 0 0 0 2 2" />
      </svg>
    </button>
    <p>这里是手机上的共享文件夹。卸载 Sanaka 前请先备份。</p>
    <div className="link-row">
      <button disabled={busy} onClick={() => void action('addSharedFiles')}>添加文件</button>
      <button disabled={busy} className="accent" onClick={() => void action('openSharedFiles')}>在手机上打开</button>
    </div>
    {message && <p role="status">{message}</p>}
  </div>;
}
