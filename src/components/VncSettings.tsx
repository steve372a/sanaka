import { useEffect, useRef, useState } from 'react';
import type { SakaMachine } from '../domain/schemas';
import './vnc-settings.css';
import { SettingsDisclosure } from './SettingsDisclosure';

type Config = NonNullable<SakaMachine['network']['vnc']>;
const paths = {
  display: 'M13 17H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v6M10 17v4m-4 0h7M14 12l8 3.5-3.3 1.3-1.2 3.7Z',
  local: 'M3 4h18v12H3zM12 16v4m-5 0h10',
  lan: 'M2 8a16 16 0 0 1 20 0M5 12a11 11 0 0 1 14 0m-11 4a6 6 0 0 1 8 0M12 20h.01',
  lock: 'M5 10h14v11H5zM8 10V7a4 4 0 0 1 8 0v3m-4 4v3',
  open: 'M5 10h14v11H5zM8 10V7a4 4 0 0 1 8 0m-4 7v3',
  warn: 'M12 3 1.5 21h21ZM12 9v5m0 3h.01'
};
function Icon({ name }: { name: keyof typeof paths }) {
  return <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={paths[name]} /></svg>;
}
function Switch({ label, checked, toggle }: { label: string; checked: boolean; toggle: (next: boolean) => void }) {
  return <label className="ios-toggle">
    <input type="checkbox" role="switch" aria-label={label} checked={checked} onChange={event => toggle(event.target.checked)} />
    <span className="ios-toggle__track"><span className="ios-toggle__thumb" /></span>
  </label>;
}

type Props = { id: string; value?: Config; change: (config: Config) => void; blockSave: (pending: boolean) => void };
export function VncSettings({ id, value, change, blockSave }: Props) {
  const [enabled, setEnabled] = useState(!!value?.enabled);
  const [port, setPort] = useState(String(value?.port ?? 5900));
  const [lan, setLan] = useState(value?.lan ?? false);
  const [protect, setProtect] = useState(!!value && (value.auth === 'password' || !!value.credential));
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const revision = useRef(0);
  const passwordEdited = useRef(false);
  useEffect(() => () => { revision.current++; blockSave(false); }, [blockSave]);
  const stored = !passwordEdited.current && value?.credential && value.port === Number(port) && value.lan === lan;

  // Only write a complete, validated configuration to the draft. Discard late keychain replies.
  async function update(patch: Partial<{ enabled: boolean; port: string; lan: boolean; protect: boolean; password: string }>) {
    const next = { enabled, port, lan, protect, password, ...patch };
    const request = ++revision.current;
    if (patch.password !== undefined) passwordEdited.current = true;
    if (!next.enabled || !next.protect) passwordEdited.current = false;
    setEnabled(next.enabled); setPort(next.port); setLan(next.lan); setProtect(next.protect);
    setPassword(next.protect && next.enabled ? next.password : '');
    setError('');
    if (!next.enabled) {
      blockSave(false);
      if (value) change({ ...value, enabled: false });
      setPort(String(value?.port ?? 5900)); setLan(value?.lan ?? false);
      setProtect(!!value && (value.auth === 'password' || !!value.credential));
      return;
    }
    blockSave(true);
    const config = { enabled: true, port: Number(next.port), lan: next.lan };
    if (!/^\d+$/.test(next.port) || config.port < 1024 || config.port > 65535) return setError('请输入 1024 到 65535 之间的端口号');
    let credential = '';
    if (next.protect) {
      if (!next.password && !passwordEdited.current && value?.credential && value.port === config.port && value.lan === config.lan) {
        credential = value.credential;
      } else {
        if (!next.password) return setError(!passwordEdited.current && value?.credential ? '连接范围或端口已变更，请重新输入密码' : '请设置密码，或关闭密码保护');
        if (!/^[!-~]{1,8}$/.test(next.password)) return setError('请输入 1 至 8 位英文字母、数字或半角符号');
        try {
          credential = await window.electronAPI.runtime.sealVnc!(id, { port: config.port, lan: config.lan }, next.password);
        } catch (e) { if (request === revision.current) setError(String(e)); return; }
        if (request !== revision.current) return;
      }
    }
    change({ ...config, auth: next.protect ? 'password' : 'none', credential });
    blockSave(false);
  }
  return <section className="vnc-access" data-enabled={enabled} aria-label="VNC 外部连接">
    <div className="vnc-access__row">
      <span className="vnc-access__mark"><Icon name="display" /></span>
      <div className="vnc-access__title"><strong>VNC 外部连接</strong>
        <small>{enabled ? '保存后，下次启动虚拟机时生效' : '通过 VNC 客户端查看和控制这台虚拟机'}</small>
      </div>
      <Switch label="VNC 外部连接" checked={enabled} toggle={enabled => void update({ enabled })} />
    </div>
    <SettingsDisclosure open={enabled}><div className="vnc-access__body">
      <div className="vnc-access__fields">
        <div className="field"><span className="field__label">连接范围</span>
          <div className="vnc-access__scope" data-lan={lan} role="group" aria-label="连接范围">
            {([false, true] as const).map(remote => <button key={String(remote)} type="button" aria-pressed={remote === lan} onClick={() => void update({ lan: remote })}>
              <Icon name={remote ? 'lan' : 'local'} />{remote ? '局域网' : '仅本机'}
            </button>)}
          </div>
        </div>
        <label className="field"><span className="field__label">TCP 端口</span>
          <input type="text" disabled={!enabled} inputMode="numeric" value={port} onChange={event => void update({ port: event.target.value })} />
        </label>
      </div>
      <div className="vnc-access__row"><Icon name={protect ? 'lock' : 'open'} />
        <div className="vnc-access__title">密码保护<small>{protect ? '连接时需要密码' : '无需密码即可连接'}</small></div>
        <Switch label="密码保护" checked={protect} toggle={protect => void update({ protect })} />
      </div>
      <SettingsDisclosure open={protect}><label className="field"><span className="field__label">VNC 密码</span>
        <input type="password" disabled={!enabled || !protect} autoComplete="new-password" placeholder={stored ? '已设置，输入新密码可更换' : '1 至 8 位英文、数字或半角符号'} value={password} onChange={event => void update({ password: event.target.value })} />
      </label></SettingsDisclosure>
      {error && <div role="alert">{error}</div>}
      <SettingsDisclosure open={lan}><div className="vnc-access__notice"><Icon name="warn" /><span>{protect ? '监听所有 IPv4 接口。VNC 画面和输入未加密，请仅在可信网络使用。' : '监听所有 IPv4 接口。任何能访问该端口的人都能直接控制虚拟机。'}</span></div></SettingsDisclosure>
    </div></SettingsDisclosure>
  </section>;
}
