const fs = require('node:fs/promises');
const { randomUUID, randomBytes } = require('node:crypto');
const { parse, stringify } = require('smol-toml');
const path = require('node:path');
const { performance } = require('node:perf_hooks');

// Never open a guest image for writing. Measure a private, short-lived file
// beside the VM configuration, including the time to sync its contents.
async function tempWriteRate(configPath) {
  const file = path.join(path.dirname(configPath), `.sanaka-test-${randomUUID()}.tmp`);
  const data = randomBytes(1024 * 1024);
  const handle = await fs.open(file, 'wx', 0o600);
  try {
    const start = performance.now();
    for (let i = 0; i < 16; i++) await handle.writeFile(data);
    await handle.sync();
    return Math.round(16 * data.length / (100 * (performance.now() - start)));
  } finally {
    try { await handle.close(); } finally { await fs.unlink(file); }
  }
}

// One framed message per POST. No filenames or free-form commands from the guest.
function decode(packet) {
  if (packet.length !== 3 || !/^~[@-c]!$/.test(packet)) return null;
  const value = packet.charCodeAt(1) - 64;
  return { boot_order: ['none', 'floppy', 'disk', 'cdrom'][Math.floor(value / 9)],
    bios_hold: [2, 5, 8][Math.floor(value / 3) % 3], bios_speed: value % 3 };
}

async function persist(record, settings) {
  const path = record.configPath;
  const machine = parse(await fs.readFile(path, 'utf8'));
  if (machine.kind !== 'machine' || machine.id !== record.machineId || !machine.system) throw Error('Machine changed');
  Object.assign(machine.system, settings);
  const tmp = `${path}.${randomUUID()}.tmp`;
  try {
    await fs.writeFile(tmp, stringify(machine), { flag: 'wx' });
    await fs.rename(tmp, path);
  } finally { await fs.unlink(tmp).catch(() => {}); }
  Object.assign(record.machine.system, settings);
}

function watch(record, changed, warn, onBoot = null) {
  const qmp = record.qmpClient;
  let timer, generation = 0, pending;
  function finish(ok) {
    if (!pending) return;
    clearTimeout(pending.timeout);
    pending.resolve(ok);
    pending = undefined;
  }
  function close() { generation++; clearTimeout(timer); finish(false); }
  async function restart(key) {
    if (!['f2', 'f12'].includes(key) || pending) return false;
    const result = new Promise(resolve => {
      pending = { key, resolve, timeout: setTimeout(() => finish(false), 20000) };
    });
    try { await qmp.systemReset(); }
    catch (error) { finish(false); throw error; }
    return result;
  }
  const keypress = data => qmp.execute('send-key', { keys: [{ type: 'qcode', data }], 'hold-time': 22 });
  function arm() {
    clearTimeout(timer);
    const current = ++generation;
    const request = pending;
    if (record.bootFailure) onBoot?.('');
    let attempts = false, deadline = 0;
    let packet = '', empty = 0, sent = false, menu = '', lastTest = -Infinity;
    async function read() {
      try {
        const data = await qmp.execute('ringbuf-read', { device: 'snmenu', size: 256, format: 'base64' });
        if (generation !== current) return;
        const bytes = Buffer.from(data, 'base64').toString('latin1');
        packet += bytes;
        if (packet === '~' && !sent && request && pending === request) {
          sent = true;
          await keypress(request.key);
        }
        if (!menu && /^~[#%]/.test(packet)) {
          menu = packet[1];
          packet = '~' + packet.slice(2);
          if (request && pending === request) finish(menu === (request.key === 'f2' ? '#' : '%'));
        }
        if (menu === '#' && packet === '~?' && performance.now() - lastTest > 900) {
          packet = '~';
          lastTest = performance.now();
          const rate = await tempWriteRate(record.configPath).catch(() => 0);
          const digits = /^[0-9]{1,7}$/.test(String(rate)) ? String(rate) : '0';
          for (const key of ['f6', ...digits, 'f7']) {
            if (current !== generation || performance.now() - lastTest > 2400) break;
            await keypress(key);
          }
        }
        if (generation !== current) return;
        if (!attempts && packet.includes('!')) {
          if (request && pending === request) finish(false);
          const end = packet.indexOf('!') + 1;
          const header = packet.slice(0, end);
          const settings = decode(header);
          if (settings) {
            await persist(record, settings);
            if (generation !== current) return;
            changed(settings);
            const order = { none: 'cad', floppy: 'a', disk: 'c', cdrom: 'd' }[settings.boot_order];
            await qmp.humanMonitorCommand(`boot_set ${order}`);
          } else if (header !== '~!') return;
          if (!onBoot || generation !== current) return;
          attempts = true;
          deadline = performance.now() + 120000;
          packet = packet.slice(end);
        }
        if (attempts) {
          // Never accept free-form guest text. A successful handoff disarms the reader.
          if (/^[1345789abcdxhfHFrijkuIJKU]{0,64}-$/.test(packet)) {
            onBoot(packet.slice(0, -1) || 'z');
            return;
          }
          if (!/^[1345789abcdxhfHFrijkuIJKU]{0,64}$/.test(packet) || performance.now() > deadline) return;
        } else if ((!packet && ++empty > 100) || !/^~?[@-c]?$/.test(packet)) return;
        timer = setTimeout(read, request && !sent ? 60 : 200);
        timer.unref();
      } catch (e) { if (generation === current) warn(e); }
    }
    void read();
  }
  arm();
  return { arm, close, restart };
}
module.exports = { watch, decode, persist };
