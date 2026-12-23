const path = require('node:path');

// Only internally allocated identifiers enter HMP. Paths always travel via QMP.
async function opticalDrives(record, op, slot, isoPath, resolvePath) {
  const q = record.qmpClient;
  const names = record.opticalNames ??= new Map();
  const find = async id => (await q.queryBlock()).find(d => d.removable && d.device === id);
  if (op === 'add') {
    record.discSerial = (record.discSerial || 0) + 1;
    const id = `sncd${record.discSerial}`;
    const result = await q.humanMonitorCommand(`drive_add 0 if=none,id=${id},media=cdrom,readonly=on`);
    if (result.trim() !== 'OK') throw new Error('drive');
    let attached = false;
    try {
      const buses = [record.usbController, 'usb-bus.0', 'xhci.0'].filter(Boolean);
      for (const bus of [...buses, undefined]) {
        try {
          await q.execute('device_add', { driver:'usb-storage', drive:id, id:`dev${id}`, serial:id, removable:true, bus });
          attached = true;
          break;
        } catch (e) { if (!bus) throw e; }
      }
      if (!await find(id)) throw new Error('unavailable');
      names.set(id, '');
    } catch (e) {
      if (attached) await q.execute('device_del', {id:`dev${id}`});
      else await q.humanMonitorCommand(`drive_del ${id}`);
      throw e;
    }
  } else if (op !== 'list') {
    if ((slot !== 'cd0' && !names.has(slot)) || (op === 'remove' && slot === 'cd0')) throw new Error('slot');
    const before = await find(slot);
    if (!before) throw new Error('offline');
    if (op === 'mount') {
      if (typeof isoPath !== 'string' || !/\.(iso|img)$/i.test(isoPath)) throw new Error('file');
      const filename = await resolvePath(isoPath, slot);
      await q.execute('blockdev-change-medium', {device:slot, filename, format:'raw', force:true, 'read-only-mode':'read-only'});
      if (!(await find(slot))?.inserted?.ro) throw new Error('media');
    } else if (op === 'eject' || op === 'remove') {
      if (before.inserted) await q.execute('eject',{device:slot,force:true});
      if ((await find(slot))?.inserted) throw new Error('locked');
    } else throw new Error('operation');
    const file = op === 'mount' ? isoPath : '';
    if (slot === 'cd0') {
      if (record.machine.media) record.machine.media.iso = file;
    } else names.set(slot, path.basename(file));
    if (op === 'remove') {
      await q.execute('device_del',{id:`dev${slot}`});
      for (let i=0; i<40 && await find(slot); i++) await new Promise(done => setTimeout(done,50));
      if (await find(slot)) throw new Error('busy');
      names.delete(slot);
    }
  }
  return (await q.queryBlock()).filter(d => d.removable && (d.device === 'cd0' || names.has(d.device)))
    .map(d => ({slot:d.device, name: !d.inserted ? '' : (d.device === 'cd0' ? path.basename(record.machine.media?.iso || d.inserted.file || '') : names.get(d.device))}));
}
module.exports = { opticalDrives };
