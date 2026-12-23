import { version } from '../../package.json';
import { defaultSettings } from '../domain/defaults';
import type { RecentEntry, SakaMachine, TemplateCatalogEntry } from '../domain/schemas';
import { createMachineFromTemplate } from '../domain/templates';
import { makeRecentEntry } from '../lib/machine';
import { parseSakaContent, serializeSakaMachine } from '../lib/saka';
import { androidDefaults, diskEntry, draftId, native, notice, storedObject } from './platform';
import { command, runtime } from './runtime';
import { remoteMachine } from './remoteMachine';
import type { PrepareManagedDiskRequest, ConvertDiskImageRequest, ResizeDiskImageRequest } from '../types/electron';

const storage = window.SanakaNative!;
const snapshot = () => JSON.parse(storage.read('snapshot'));
const device = snapshot();
const pathOf = (id: string) => `/machines/${id}`;
function save(key: string, value: string) {
  if (!storage.write(key, value)) throw new Error('手机存储空间不足，保存失败');
}
function saveSaka(path: string, content: string) {
  const machine = parseSakaContent(content);
  if (machine.kind !== 'machine' || path !== pathOf(machine.id)) throw new Error('虚拟机和存储目录不匹配');
  save(path, content);
  return { path, configPath: path };
}
function list(): RecentEntry[] {
  try {
    const entries = JSON.parse(storage.read('recents') || '[]');
    if (Array.isArray(entries)) return entries.filter(e => typeof e?.path === 'string' && typeof e?.id === 'string');
  } catch { /* A damaged recent list must not prevent startup. */ }
  return [];
}
function setList(items: RecentEntry[]) {
  save('recents', JSON.stringify(items));
  return items;
}
if (!storage.read('recents')) {
  const m = createMachineFromTemplate('win7');
  androidDefaults(m);
  m.id = 'mobile';
  m.title = 'Windows 7';
  Object.assign(m.system, { cpu_cores: Number(device.cores), cpu_model: device.cpu, memory_mib: Number(device.ram) });
  if (device.disk) m.disks = [{ ...diskEntry(device.disk), interface: device.bus === 'SAS' ? 'scsi' : 'sata' }];
  m.media.iso = device.iso;
  saveSaka(pathOf(m.id), serializeSakaMachine(m));
  setList([makeRecentEntry(m, pathOf(m.id))]);
}

const state = (id: string, status = 'running') => ({ machineId: id, bundlePath: pathOf(id), configPath: pathOf(id),
  status, arch: parseSakaContent(storage.read(pathOf(id))).system.arch, displayFrontend: 'sanaka', displayBackend: 'vnc', startedAt: new Date().toISOString() });
const listeners = new Set<(event: unknown) => void>();
function applyBios(id: string) {
  const key = `bios-pending-${id}`;
  const pending = storage.read(key);
  if (!pending || !/^([0-9]|[12][0-9]|3[0-5])$/.test(pending)) return;
  const value = Number(pending);
  const machine = parseSakaContent(storage.read(pathOf(id)));
  if (machine.kind !== 'machine' || machine.id !== id) return;
  const bios = { boot_order: ['none', 'floppy', 'disk', 'cdrom'][Math.floor(value / 9)],
    bios_hold: [2, 5, 8][Math.floor(value / 3) % 3], bios_speed: value % 3 };
  Object.assign(machine.system, bios);
  saveSaka(pathOf(id), serializeSakaMachine(machine));
  save(key, '');
  listeners.forEach(fn => fn({ type: 'machine-updated', machineId: id, bios }));
}
// Also recover saves made while the Android activity was closed.
for (const entry of list()) {
  try { if (entry.kind === 'machine') applyBios(entry.id); } catch (error) { console.warn(error); }
}
let running = device.running;
window.sanakaEvent = (name, value) => {
  if (name === 'bios') applyBios(value);
  if (name === 'runtime') {
    const next = snapshot().running;
    if (next || running) listeners.forEach(fn => fn({ state: state(next || running, next ? 'running' : 'stopped') }));
    running = next;
  }
  window.dispatchEvent(new CustomEvent(`android:${name}`, { detail: value }));
};
async function pick(action: string) {
  const id = draftId;
  const path = await native(action, { id }).catch(notice);
  return path && draftId === id ? { path } : null;
}
async function image(action: string, request: object, id = draftId) {
  const result = await native(action, { id, request });
  return JSON.parse(result);
}
function failed(error: Error) { return { ok: false, error: error.message }; }
function loadSettings() {
  const saved = storedObject('settings');
  const catalog: TemplateCatalogEntry[] = Array.isArray(saved.templateCatalog)
    ? saved.templateCatalog.filter((t: TemplateCatalogEntry) => typeof t?.key === 'string') : defaultSettings.templateCatalog;
  // Older APKs persisted only four templates. Respect explicit order and disabled entries.
  const missing = defaultSettings.templateCatalog.filter(t => !catalog.some(item => item.key === t.key));
  const sorted = [...catalog].sort((a,b) => a.order - b.order);
  const originalOrder = sorted.every(item => defaultSettings.templateCatalog.some(t => t.key === item.key && t.order === item.order));
  const entries = originalOrder ? [...catalog, ...missing].sort((a,b) => a.order - b.order)
    : [...sorted, ...missing].map((item, order) => ({ ...item, order }));
  return { ...defaultSettings, theme: matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light',
    ...saved, templateCatalog: entries };
}
const api = {
  app: {
    getMetadata: async () => ({ name: 'Sanaka', platform: 'android', arch: device.arch, version, defaultMachineDirectory: '应用内存储' }),
    openExternal: (url: string) => native('open', { url }).catch(notice)
  },
  settings: {
    load: async () => loadSettings(),
    save: async (settings: unknown) => save('settings', JSON.stringify(settings))
  },
  updater: { getCurrentInfo: async () => ({ currentVersion: version }), onUpdateAvailable: () => () => {} },
  recents: {
    list: async () => list(),
    push: async (entry: RecentEntry) => setList([entry, ...list().filter(item => item.path !== entry.path)]),
    remove: async (path: string) => setList(list().filter(item => item.path !== path)),
    reorder: async (paths: string[]) => setList(list().sort((a,b) => paths.indexOf(a.path) - paths.indexOf(b.path)))
  },
  dialogs: {
    pickDisk: () => pick('disk'), pickIso: () => pick('iso'),
    pickFirmwareCode: () => pick('firmware'), pickFirmwareVars: () => pick('firmware')
  },
  disks: {
    closeWorkspace: () => native('closeWorkspace'),
    onDiskProgress: (fn: (e:{stage:string;percent:number})=>void) => {
      const receive=(event:Event)=>{
        const [stage,percent]=(event as CustomEvent<string>).detail.split(' ');
        fn({stage,percent:Number(percent)});
      };
      window.addEventListener('android:diskProgress',receive);
      return ()=>window.removeEventListener('android:diskProgress',receive);
    },
    workspace: async ({file,request}:{file:string;request:Record<string,unknown>}) => {
      const data = await native('workspace',{id:draftId,disk:file,request});
      return data ? JSON.parse(data) : {ok:false,error:'cancel'};
    },
    prepareManaged: (r: PrepareManagedDiskRequest) => image('create', r, r.bundlePath.split('/').pop()).catch(failed),
    getInfo: (path: string) => image('info', { path }),
    listLocalImages: (bundle: string) => image('images', {}, bundle.split('/').pop()),
    resize: (r: ResizeDiskImageRequest) => image('resize', r).catch(failed),
    convert: (r: ConvertDiskImageRequest) => image('convert', r).catch(failed),
    reclaimSpace: (path: string) => image('reclaim', { path }).catch(failed)
  },
  files: {
    openSaka: async () => {
      const content = await native('template');
      if (!content) return null;
      let parsed;
      try { parsed = parseSakaContent(content); } catch { throw new Error('无法读取模板，请检查文件格式'); }
      if (parsed.kind !== 'template') throw new Error('请选择虚拟机模板');
      const path = `/templates/${crypto.randomUUID()}`;
      save(path, content);
      return { path, configPath: path, content };
    },
    pathExists: async (path: string) => !!storage.read(path),
    readSaka: async (path: string) => storage.read(path) ? { path, configPath: path, content: storage.read(path) } : null,
    saveSaka: async (path: string, content: string) => saveSaka(path, content),
    saveSakaAs: async (_name: string, content: string) => saveSaka(pathOf(parseSakaContent(content).id), content),
    createMachineBundle: async ({ content }: {content: string}) => saveSaka(pathOf(parseSakaContent(content).id), content),
    trashMachineBundle: async (path: string) => {
      if (path === pathOf(snapshot().running)) throw new Error('请先关闭虚拟机');
      const trash = JSON.parse(storage.read('trash') || '{}');
      trash[path] = storage.read(path);
      save('trash', JSON.stringify(trash));
      save(path, '');
    }
  },
  runtime: {
    sealVnc: (id: string, config: {port:number;lan:boolean}, password:string) => native('sealVnc', {id, ...config, password}),
    ...runtime,
    snapshot: async ({ machineId, operation, tag }: import('../types/electron').SnapshotRequest) =>
      JSON.parse(await native('snapshot', { id: machineId, operation, tag })),
    listRunningMachines: async () => running ? [state(running)] : [],
    onRuntimeEvent: (fn: (event: unknown) => void) => { listeners.add(fn); return () => listeners.delete(fn); },
    startMachine: async (path: string, hostRequest?: string) => {
      try {
        const m = parseSakaContent(storage.read(path)) as SakaMachine;
        await native('start', { id: m.id, arch: m.system.arch, args: command(m).args, hostRequest,
          openGL: m.display.gpu === 'vmvga' && m.display.renderer === 'opengl',
          autoRenderer: m.display.gpu === 'vmvga' && m.display.renderer === 'auto',
          vnc: m.network.vnc,
          clipboard: m.integration.clipboard.enabled && m.network.enabled });
        running = m.id;
        return { ok: true, state: state(m.id) };
      } catch (e) { return { ok: false, error: (e as Error).message }; }
    },
    stopMachine: (id: string) => native('shutdown', { id }),
    forceStopMachine: (id: string) => native('force', { id })
  }
};
window.electronAPI = api as unknown as Window['electronAPI'];

window.addEventListener('android:remoteHost', event => {
  const request = JSON.parse((event as CustomEvent<string>).detail);
  const requestId = request.requestId;
  void remoteMachine(request, {
    ids: () => list().filter(e => e.kind === 'machine' && e.path === pathOf(e.id)).map(e => e.id),
    active: () => snapshot().running || running,
    bios: id => storage.read('biosMenu') === id,
    failure: id => storage.read(`bootFailure-${id}`),
    read: id => storage.read(pathOf(id)),
    save: (m, content) => {
      saveSaka(pathOf(m.id), content);
      const { cpu_cores, memory_mib, boot_order } = m.system;
      listeners.forEach(fn => fn({type:'machine-updated', machineId:m.id, bios:{cpu_cores, memory_mib, boot_order}}));
    },
    start: async (id, key) => (await api.runtime.startMachine(pathOf(id), key)).ok,
    native
  }).then(result => native('hostReply', { requestId, result }), () => native('hostReply', { requestId }))
    .catch(() => { /* The activity has closed. */ });
});

function theme() {
  const consoleOpen = document.documentElement.classList.contains('android-view');
  const dark = consoleOpen || document.documentElement.dataset.theme === 'dark';
  const background = getComputedStyle(document.body).backgroundColor.match(/\d+/g);
  const color = background && background.length === 3
    ? '#' + background.map(value => Number(value).toString(16).padStart(2, '0')).join('')
    : dark ? '#241c30' : '#faf7fb';
  void native('theme', { consoleOpen, dark, color: consoleOpen ? '#1c1724' : color });
}
new MutationObserver(theme).observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme', 'class'] });
theme();
window.sanakaBack = () => {
  const event = new Event('android:back', { cancelable: true });
  if (!window.dispatchEvent(event)) return;
  if (document.querySelector('.material-select__anchor--open')) {
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    return;
  }
  const overlay = document.querySelector<HTMLElement>('.disk-image-manager-overlay--open, .modal-backdrop, .material-select__backdrop, .context-menu-backdrop, .about-dialog-backdrop, .about-page__close, .accent-dialog-backdrop');
  if (overlay) { overlay.click(); return; }
  if (location.hash && location.hash !== '#/') {
    if (history.state?.idx > 0) history.back(); else location.hash = '/';
  } else void native('exit');
};
window.addEventListener('unhandledrejection', e => console.error(String(e.reason)));
