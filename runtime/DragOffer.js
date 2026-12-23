const { randomUUID } = require('node:crypto');
const { TextDecoder } = require('node:util');
const block = 1024 * 1024;

// Wire order is also the index used by the guest. Do not sort entries.
function parseOffer(body, safeName) {
  const entries = [], seen = new Map(), groups = new Map();
  let total = 0;
  const decoder = new TextDecoder('utf-8', {fatal:true, ignoreBOM:true});
  for (const row of body.toString('latin1').replace(/\n$/, '').split('\n')) {
    const match = /^([df]) (\d+) ([A-Za-z0-9+/]+={0,2})$/.exec(row);
    if (!match || entries.length >= 100000) throw Error('Invalid drag list');
    const dir = match[1] === 'd', size = Number(match[2]);
    const raw = Buffer.from(match[3], 'base64');
    if (raw.toString('base64') !== match[3]) throw Error('Invalid drag name');
    const name = decoder.decode(raw);
    const parent = name.slice(0, Math.max(0, name.lastIndexOf('/')));
    const key = name.normalize('NFC').toLowerCase();
    if (name.length > 1024 || !name.split('/').every(n => safeName(n) && Buffer.byteLength(n) <= 255) ||
        seen.has(key) || (parent && seen.get(parent.normalize('NFC').toLowerCase()) !== parent) ||
        (dir && size) || !Number.isSafeInteger(total += size)) throw Error('Invalid drag entry');
    seen.set(key, dir ? name : null);
    const entry = {index:entries.length, name, size, dir, parent};
    if (!parent) groups.set(name, []);
    groups.get(name.split('/',1)[0]).push(entry);
    entries.push(entry);
  }
  return {entries, roots:entries.filter(e => !e.parent), groups, total};
}

async function receive(req, limit) {
  const size = Number(req.headers['content-length'] ?? 0);
  if (!Number.isSafeInteger(size) || size < 0 || size > limit) throw Error('Invalid transfer size');
  const chunks = [];
  let remaining = size;
  for await (const chunk of req) {
    if ((remaining -= chunk.length) < 0) throw Error('Unexpected transfer data');
    chunks.push(chunk);
  }
  const data = Buffer.concat(chunks);
  if (data.length !== size) throw Error('Incomplete transfer');
  return data;
}

class DragOffer {
  constructor(transfer, x, y, safeName) {
    this.transfer = transfer;
    this.safeName = safeName;
    this.controller = new AbortController();
    this.signal = this.controller.signal;
    this.id = randomUUID();
    this.ready = this.ask('offer', this.id, `${x} ${y}`);
    this.queue = Promise.resolve();
    this.bytes = 0;
  }
  ask(op, id, args, size) {
    return new Promise((resolve, reject) => {
      if (this.signal.aborted || this.pending) return reject(Error('Inactive drag'));
      const timer = setTimeout(() => this.close('虚拟机文件传输超时'), 30000);
      timer.unref();
      this.pending = {op, id, size, resolve, reject, timer};
      this.command = `${op} ${id} ${args}`;
      this.transfer.wakePollers();
    });
  }
  async accept(req, res, op, id) {
    const p = this.pending;
    if (!p || p.id !== id || p.op !== op || this.command || p.busy) throw Error('Stale drag request');
    p.busy = true;
    try {
      const data = await receive(req, p.size ?? 16 * block);
      if (this.pending !== p || (op === 'slice' && data.length !== p.size)) throw Error('Invalid drag data');
      if (op === 'offer' && data.length) Object.assign(this, parseOffer(data, this.safeName));
      clearTimeout(p.timer);
      this.pending = null;
      res.end();
      p.resolve(data.length ? data : null);
    } catch (error) {
      this.close('无法读取所选文件，文件可能已经更改');
      throw error;
    }
  }
  read(index, offset, length) {
    const work = this.queue.then(async () => {
      const entry = this.entries[index];
      if (this.signal.aborted || !entry || entry.dir || !Number.isSafeInteger(offset) || offset < 0 ||
          !Number.isSafeInteger(length) || length < 1 || length > block || offset+length > entry.size) throw Error('Invalid range');
      const cached = this.cache;
      if (cached?.index === index && offset >= cached.offset && offset+length <= cached.offset+cached.data.length) {
        return cached.data.subarray(offset-cached.offset, offset-cached.offset+length);
      }
      const size = Math.min(block, entry.size-offset);
      const data = await this.ask('slice', `${this.id}.${randomUUID()}`, `${index} ${offset}:${size}`, size);
      this.cache = {index, offset, data};
      // File managers may probe headers or seek back and read them again.
      // Count each requested span once, including overlapping prefetch blocks.
      const ranges = entry.ranges ??= [];
      let left = offset, right = offset + data.length;
      let i = ranges.length;
      while (i && ranges[i-1][1] >= left) i--;
      let end = i;
      while (end < ranges.length && ranges[end][0] <= right) {
        const [a,b] = ranges[end++];
        left = Math.min(left,a);
        right = Math.max(right,b);
        this.bytes -= b-a;
      }
      ranges.splice(i,end-i,[left,right]);
      this.bytes += right-left;
      this.transfer.notify('接收虚拟机文件', {done:Math.min(this.total,this.bytes), total:this.total});
      clearTimeout(this.status);
      this.status = setTimeout(() => this.transfer.notify(''), 1500);
      return data.subarray(0, length);
    });
    this.queue = work.catch(() => {});
    return work;
  }
  close(message = '') {
    if (this.signal.aborted) return;
    this.controller.abort();
    clearTimeout(this.status);
    if (this.pending) {
      clearTimeout(this.pending.timer);
      this.pending.reject(Error('Drag ended'));
    }
    this.pending = this.command = this.cache = null;
    if (this.transfer.offer === this) this.transfer.offer = null;
    if (message || this.bytes) this.transfer.notify(message);
  }
}
module.exports = { DragOffer, parseOffer };
