const os = require('node:os');

// Each viewer computes its own deltas. There is no timer when the overlay is off.
function deviceStats() {
  let total = 0, busy = 0;
  for (const { times: t } of os.cpus()) {
    const used = t.user + t.nice + t.sys + t.irq;
    total += used + t.idle;
    busy += used;
  }
  const memory = os.totalmem();
  return { busy, total, scope: 'device', memory: memory ? 100 * (1 - os.freemem() / memory) : null };
}
module.exports = { deviceStats };
