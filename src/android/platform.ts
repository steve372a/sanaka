import type { SakaMachine } from '../domain/schemas';

declare global {
  interface Window {
    SanakaNative?: { read(key: string): string; write(key: string, value: string): boolean; post(json: string): void; mac(id: string): string; ready?(): void; failed?(): void };
    sanakaReply?: (seq: number, value: string, error: string) => void;
    sanakaEvent?: (name: string, value: string) => void;
    sanakaBack?: () => void;
  }
}

export const android = Boolean(window.SanakaNative);
export let draftId = '';
export function setDraftId(id: string) { draftId = id; }
export function storedObject(key: string) {
  try {
    const obj = JSON.parse(window.SanakaNative?.read(key) || '{}');
    if (obj && typeof obj === 'object' && !Array.isArray(obj)) return obj;
  } catch { /* Keep the original value in storage. */ }
  return {};
}
const defaults = { mode: 1, keepAwake: true, cores: 0, ram: 0, accel: '', boot: '' };
export function mobileSettings(): typeof defaults {
  const prefs = storedObject('preferences');
  // 0.4 wrote these two defaults even when only screen preferences changed.
  if (!prefs.templateDefaults) {
    if (prefs.accel === 'mttcg') delete prefs.accel;
    if (prefs.boot === 'cdrom') delete prefs.boot;
  }
  return { ...defaults, ...prefs };
}
export const scaleNames = ['100%', '适应窗口', '拉伸'];
export function androidDefaults(machine: SakaMachine, previous?: SakaMachine) {
  const prefs = mobileSettings();
  if (prefs.cores) machine.system.cpu_cores = prefs.cores;
  if (prefs.ram) machine.system.memory_mib = prefs.ram;
  if (prefs.accel === 'mttcg' || prefs.accel === 'tcg') machine.system.accelerator = prefs.accel;
  if (prefs.boot === 'disk' || prefs.boot === 'cdrom') machine.system.boot_order = prefs.boot;
  if (previous) {
    machine.disks = previous.disks;
    machine.media = previous.media;
  }
}

let seq = 0;
const requests = new Map<number, (value: string, error: string) => void>();
if (android) window.sanakaReply = (n, value, error) => {
  requests.get(n)?.(value, error);
  requests.delete(n);
};
export function native(action: string, args: Record<string, unknown> = {}) {
  return new Promise<string>((resolve, reject) => {
    const n = ++seq;
    requests.set(n, (value, error) => error ? reject(new Error(error)) : resolve(value));
    window.SanakaNative!.post(JSON.stringify({ ...args, action, seq: n }));
  });
}
export function diskEntry(path: string): SakaMachine['disks'][number] {
  return { path, id: 'system', interface: 'sata', boot: true, readonly: false, storage_mode: 'external',
    source_path: '', format: path.split('/')[0].endsWith('.raw') ? 'raw' : 'qcow2' };
}
export function notice(error: unknown) {
  window.dispatchEvent(new CustomEvent('sanaka:web-restriction', { detail: { message: String(error instanceof Error ? error.message : error) } }));
}
