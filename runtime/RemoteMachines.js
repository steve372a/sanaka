const fs = require('node:fs/promises');
const { randomUUID, createHash } = require('node:crypto');
const { parse, stringify } = require('smol-toml');
const revision = (text) => createHash('sha256').update(text).digest('hex');
function machines(api, runtime, folder) {
  const busy = new Set();
  return async (q) => {
    if (!['list', 'stats', 'screen', 'edit', 'start', 'stop', 'force', 'reset', 'bios', 'tools', 'snapshot', 'folder'].includes(q.action)) throw Error();
    const live = await runtime.listRunningMachines();
    if (q.action === 'stats') {
      if (!live.some(vm => vm.machineId === q.id && vm.status === 'running')) throw Error();
      return require('./DeviceStats').deviceStats();
    }
    const paths = new Set([
      ...live.map((r) => r.bundlePath),
      ...(await api.listRecents()).map((r) => r.path)
    ]);
    const catalog = new Map();
    for (const path of paths) {
      try {
        const file = await api.readSaka(null, path),
          m = parse(file.content);
        if (m.kind !== 'machine' || !m.id || !m.system || catalog.has(m.id)) continue;
        const active = live.find((r) => r.machineId === m.id);
        const { arch, cpu_cores: cores = 2, memory_mib: ram = 2048, boot_order: boot = 'none' } = m.system;
        catalog.set(m.id, {
          path,
          file,
          m,
          active,
          info: {
            id: m.id,
            title: m.title,
            templateLabel: m.template?.label,
            author: m.author,
            consoleActions: true,
            biosMenu: !!active?.biosMenu,
            bootFailure: active?.bootFailure,
            arch,
            cores,
            ram,
            boot,
            status: active?.status || 'stopped',
            revision: revision(file.content)
          }
        });
      } catch {
        /* Removed or invalid local recent. */
      }
    }
    if (q.action === 'list') return [...catalog.values()].map((x) => x.info);
    const item = catalog.get(q.id);
    if (!item || busy.has(q.id)) throw Error();
    const { file, m, path, active, info } = item;
    if (q.action === 'screen' && active?.status === 'running' && active.displayBackend === 'vnc')
      return active.displayPort;
    if (['tools', 'snapshot', 'folder', 'bios'].includes(q.action) && active?.status !== 'running') throw Error();
    if (q.action === 'folder') {
      if (!folder || !['shareStatus','shareStart','shareProbe','shareLive','shareDisk','shareStop','shareOpen'].includes(q.operation)) throw Error();
      // Only a local picker can supply a path. Never send host paths to a peer.
      const share = await folder({ id: m.id, action: q.operation, readonly: q.readonly !== false });
      return share && { name: share.name, readonly: share.readonly, drive: share.drive, ...(share.state ? { state: share.state } : {}) };
    }
    busy.add(q.id);
    try {
      if (q.action === 'snapshot') {
        if (!['list','save','load','delete'].includes(q.operation)) throw Error();
        return await runtime.snapshot({ machineId: m.id, operation: q.operation, tag: q.tag });
      }
      if (q.action === 'tools') {
        if (!['windows','linux'].includes(q.os)) throw Error();
        const mount = q.os === 'linux' ? await runtime.mountSanakaToolsLinuxIso(m.id) : await runtime.mountSanakaToolsIso(m.id);
        if (!mount.ok) throw Error();
        return true;
      }
      if (q.action === 'edit' && !active) {
        if (
          !Number.isInteger(q.ram) ||
          q.ram < 64 ||
          q.ram > 262144 ||
          !Number.isInteger(q.cores) ||
          q.cores < 1 ||
          q.cores > 64 ||
          !['none', 'disk', 'cdrom', 'floppy'].includes(q.boot) ||
          q.revision !== info.revision
        )
          throw Error();
        m.updated_at = new Date().toISOString();
        Object.assign(m.system, { memory_mib: q.ram, cpu_cores: q.cores, boot_order: q.boot });
        const tmp = file.configPath + '.' + randomUUID() + '.tmp';
        try {
          await fs.writeFile(tmp, stringify(m), { flag: 'wx', mode: 0o600 });
          if (
            (await runtime.getMachineState(q.id)) ||
            (await fs.readFile(file.configPath, 'utf8')) !== file.content
          )
            throw Error();
          await fs.rename(tmp, file.configPath);
        } finally {
          await fs.rm(tmp, { force: true });
        }
        return true;
      }
      let r;
      if (q.action === 'start' && !active) r = await runtime.startMachine(path);
      if (q.action === 'stop' && active) r = await runtime.stopMachine(q.id);
      if (q.action === 'force' && active) r = await runtime.forceStopMachine(q.id);
      if (q.action === 'reset' && active) r = await runtime.resetMachine(q.id, 'hard');
      if (q.action === 'bios' && active?.biosMenu && ['f2','f12'].includes(q.key))
        r = await runtime.resetMachine(q.id, 'hard', q.key);
      if (!r?.ok) throw Error();
      return true;
    } finally {
      busy.delete(q.id);
    }
  };
}
module.exports = { machines };
