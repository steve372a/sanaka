import type { SakaMachine } from '../domain/schemas';
import { parseSakaContent, serializeSakaMachine } from '../lib/saka';

type Request = { action: string; requestId: string; id?: string; cores?: number; ram?: number; revision?: string;
  boot?: SakaMachine['system']['boot_order']; operation?: string; os?: string; tag?: string; key?: string; readonly?: boolean };
type Workspace = {
  ids(): string[];
  active(): string;
  read(id: string): string;
  save(machine: SakaMachine, content: string): void;
  start(id: string, requestId: string): Promise<boolean>;
  native(action: string, args: Record<string, unknown>): Promise<string>;
  bios(id: string): boolean;
  failure(id: string): string;
};
async function revision(content: string) {
  const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(content));
  return Array.from(new Uint8Array(bytes), b => b.toString(16).padStart(2,'0')).join('');
}
function load(workspace: Workspace, id: string) {
  if (!/^(mobile|machine-[a-zA-Z0-9-]{1,50})$/.test(id)) throw Error();
  const text = workspace.read(id);
  const m = parseSakaContent(text);
  if (m.kind !== 'machine' || m.id !== id) throw Error();
  return { m, text };
}
// Remote clients never supply file paths, device names, launch arguments or native action names.
export async function remoteMachine(q: Request, ws: Workspace) {
  const active = ws.active();
  const ids = new Set(ws.ids());
  if (active) ids.add(active);
  if (q.action === 'list') {
    const rows = await Promise.all(Array.from(ids, async id => {
      try {
        const { m, text } = load(ws, id);
        const live = active === id;
        return { id, title:m.title, templateLabel:m.template.label, author:m.author, consoleActions:true,
          biosMenu:live && ws.bios(id), bootFailure:live ? ws.failure(id) : '', arch:m.system.arch,
          cores:m.system.cpu_cores, ram:m.system.memory_mib, boot:m.system.boot_order,
          status:live ? 'running' : 'stopped', revision:await revision(text) };
      } catch { return null; }
    }));
    return rows.filter(Boolean);
  }
  const { id, requestId:hostRequest, operation, boot, ram, cores } = q;
  if (!id || !ids.has(id)) throw Error();
  const { m, text } = load(ws, id);
  if (q.action === 'start') {
    if (active || !await ws.start(id, hostRequest)) throw Error();
    return true;
  }
  if (q.action === 'edit') {
    if (!boot || !['none','disk','floppy','cdrom'].includes(boot) || !Number.isInteger(cores) || !cores || cores<1 || cores>64 ||
        !Number.isInteger(ram) || !ram || ram<64 || ram>262144 || q.revision !== await revision(text)) throw Error();
    if (ws.active() === id || ws.read(id) !== text || !ws.ids().includes(id)) throw Error();
    Object.assign(m.system,{cpu_cores:cores,memory_mib:ram,boot_order:boot});
    m.updated_at = new Date().toISOString();
    ws.save(m, serializeSakaMachine(m));
    return true;
  }
  if (active !== id) throw Error();
  const args = { id, hostRequest };
  switch (q.action) {
    case 'stop': await ws.native('shutdown',args); break;
    case 'force': await ws.native('force',args); break;
    case 'reset': await ws.native('reset',args); break;
    case 'bios':
      if (q.key !== 'f2' && q.key !== 'f12') throw Error();
      await ws.native('bootMenu',{...args,key:q.key}); break;
    case 'tools':
      if (q.os !== 'windows' && q.os !== 'linux') throw Error();
      await ws.native('tools',{...args,os:q.os}); break;
    case 'snapshot':
      if (!operation || !['list','save','load','delete'].includes(operation)) throw Error();
      return JSON.parse(await ws.native('snapshot',{...args,operation,tag:q.tag}));
    case 'folder': {
      if (!operation || !['shareStatus','shareStart','shareProbe','shareLive','shareDisk','shareStop'].includes(operation)) throw Error();
      const share = JSON.parse(await ws.native('remote',{hostRequest,request:{action:operation,id,readonly:q.readonly!==false}}));
      return share && {name:share.name,drive:share.drive,state:share.state,readonly:share.readonly};
    }
    default: throw Error();
  }
  return true;
}
