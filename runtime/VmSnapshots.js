const { createHash } = require('crypto');

// Only expose complete Sanaka checkpoints belonging to the current machine layout.
function snapshotKey(id, binary, args) {
  const values = [id, binary];
  for (let i = 0; i < args.length; i++) {
    if (['-m','-cpu','-machine','-smp','-device','-vga','-accel','-drive','-global','-usb'].includes(args[i])) {
      values.push(args[i]);
      if (args[i] !== '-usb') values.push(args[++i]);
    }
  }
  return createHash('sha256').update(JSON.stringify(values)).digest('hex').slice(0, 16);
}

async function snapshots(record, operation, tag) {
  const qmp = record.qmpClient;
  const blocks = await qmp.queryBlock();
  const disks = blocks.map(b => b.inserted).filter(d => d && !d.ro);
  if (record.temporaryDisks || !disks.length || disks.some(d => d.drv !== 'qcow2')) {
    return { ok: false, error: 'disk' };
  }
  const media = blocks.filter(b => b.removable).map(b => b.inserted?.file || '');
  const signature = createHash('sha256').update(JSON.stringify([record.snapshotKey, media, disks.length])).digest('hex').slice(0, 16);
  const prefix = `sanaka-${signature}-`;
  const lists = disks.map(d => d.image?.snapshots || []);
  const items = lists.flat().filter(s => s['vm-state-size'] > 0 && /^sanaka-[0-9a-f]{16}-\d{13}$/.test(s.name)
    && lists.every(list => list.some(other => other.name === s.name)))
    .map(s => ({ tag: s.name, compatible: s.name.startsWith(prefix), time: s['date-sec'] * 1000 }))
    .sort((a, b) => b.time - a.time || b.tag.localeCompare(a.tag));
  if (operation === 'list') return { ok: true, items };
  if (operation === 'save') {
    tag = prefix + Date.now();
    if (lists.some(list => list.some(s => s.name === tag))) return { ok: false, error: 'busy' };
  } else if (!['load', 'delete'].includes(operation) || !items.some(s => s.tag === tag && (s.compatible || operation === 'delete'))) {
    return { ok: false, error: 'changed' };
  }
  const command = { save: 'savevm', load: 'loadvm', delete: 'delvm' }[operation];
  const output = await qmp.humanMonitorCommand(`${command} ${tag}`);
  // Playback-only audio backends warn about the missing microphone on restore.
  const warning = output.split(/\r?\n/).filter(line => line.trim() && !line.startsWith("audio: Can not open `adc' (no host audio driver)"));
  if (warning.length) return { ok: false, error: /no space left/i.test(output) ? 'space' : 'failed' };
  if (operation === 'load' && !(await qmp.queryStatus()).running) return { ok: false, error: 'failed' };
  const result = await snapshots(record, 'list');
  if (!result.ok || result.items.some(s => s.tag === tag) !== (operation !== 'delete')) return { ok: false, error: 'failed' };
  return result;
}

module.exports = { snapshotKey, snapshots };
