const http = require('node:http');
const fs = require('node:fs');
const fsp = fs.promises;
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const { pipeline } = require('node:stream/promises');
const { once } = require('node:events');
const { spawn } = require('node:child_process');
const { createInterface } = require('node:readline');
const { DragOffer } = require('./DragOffer');
const sessions = new Map();
const encode = (s) => Buffer.from(s).toString('base64');
const safeName = (s) =>
  s &&
  s !== '.' &&
  s !== '..' &&
  !/[\x00-\x1f\\:*?"<>|]/.test(s) &&
  !/[ .]$/.test(s) &&
  !/^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i.test(s);
function relative(encoded) {
  const name = Buffer.from(encoded, 'base64').toString('utf8');
  if (!name || !name.split('/').every(safeName)) throw Error('不支持的文件名');
  return name;
}
function helper(app) {
  return app.isPackaged
    ? path.join(process.resourcesPath, 'sanaka_files.exe')
    : path.resolve(__dirname, '../sanaka-tools/dist/sanaka_files.exe');
}
async function track(app, signal) {
  const p = spawn(helper(app), ['--track'], { windowsHide: true, timeout: 125000, signal });
  let output = '';
  p.stdout.on('data', (b) => (output += b));
  if ((await once(p, 'close'))[0] !== 0) return null;
  const name = Buffer.from(output.trim().split(/\s+/).pop(), 'base64').toString('utf8');
  return path.isAbsolute(name) ? name : null;
}
async function clipboardFiles(app, paths) {
  if (process.platform !== 'win32') return [];
  const exe = helper(app);
  const p = spawn(exe, [paths ? '--write' : '--read'], { windowsHide: true, timeout: 8000 });
  const list = [];
  const lines = createInterface({ input: p.stdout });
  lines.on('line', (line) => list.push(Buffer.from(line, 'base64').toString('utf8')));
  p.stdin.on('error', () => {});
  p.stdin.end(paths ? paths.map(encode).join('\n') : '');
  if ((await once(p, 'close'))[0] !== 0) throw Error('无法读写系统剪贴板');
  return list;
}
async function manifest(paths) {
  const files = [];
  const roots = new Set();
  async function add(file, name) {
    const stat = await fsp.lstat(file);
    if (stat.isSymbolicLink() || (!stat.isFile() && !stat.isDirectory()) || !name.split('/').every(safeName))
      throw Error('不支持链接或特殊文件');
    files.push({ file, name, stat });
    if (stat.isDirectory())
      for (const child of await fsp.readdir(file)) await add(path.join(file, child), name + '/' + child);
  }
  for (const p of paths) {
    const name = path.basename(p);
    if (!name || roots.has(name.toLowerCase())) throw Error('请分开传输同名文件');
    roots.add(name.toLowerCase());
    await add(p, name);
  }
  return files;
}
class Transfer {
  constructor(notify, clipboard) {
    this.notify = notify;
    this.clipboard = clipboard;
    this.tasks = [];
    this.pollers = new Set();
    this.clipboardDir = null;
    this.clipboardEnabled = true;
    this.secret = crypto.randomBytes(24).toString('hex');
    this.last = 0;
    this.server = http.createServer({ requestTimeout: 0, headersTimeout: 10000 }, (req, res) => {
      this.handle(req, res).catch(() => {
        if (!res.headersSent) res.writeHead(409);
        res.end();
      });
    });
    this.server.maxConnections = 8;
  }
  async open() {
    this.server.listen(0, '127.0.0.1');
    await once(this.server, 'listening');
    return { ...this.state(), code: this.server.address().port + '-' + this.secret };
  }
  state() {
    return {
      clipboard: this.clipboardEnabled,
      connected: Date.now() - this.last < 5500 || !!this.uploading
    };
  }
  check(x, y, refresh = false) {
    if (!this.state().connected || this.tracking || this.tasks.length || this.uploading || this.staging) return false;
    if (!refresh && this.hover?.x === x && this.hover?.y === y && Date.now() - this.hover.time < 300)
      return this.hover.promise;
    const h = { x, y, time: Date.now(), id: crypto.randomUUID(), valid: false };
    this.hover?.resolve?.(false);
    this.hover = h;
    h.promise = new Promise((resolve) => {
      h.resolve = resolve;
      setTimeout(() => {
        if (h.resolve) {
          h.resolve = null;
          resolve(false);
        }
      }, 2500);
    });
    this.wakePollers();
    return h.promise;
  }
  async nativeDrag(x, y, start) {
    if (!this.state().connected || this.driveOnly || this.tracking || this.tasks.length || this.staging || this.uploading) return false;
    if (!this.promises) {
      this.notify('请在虚拟机中更新 Sanaka 增强功能以支持原生拖出');
      return false;
    }
    if (this.offer?.pending || this.offer?.writing) return false;
    this.offer?.close();
    this.tracking = true;
    const offer = this.offer = new DragOffer(this, x, y, safeName);
    try {
      if (!await offer.ready || offer.signal.aborted) { offer.close(); return false; }
      await start(offer);
      return !offer.signal.aborted;
    } catch (error) {
      if (offer.signal.aborted) return false;
      offer.close();
      throw error;
    } finally { this.tracking = false; }
  }
  async drag(x, y, pick) {
    if (
      !this.state().connected ||
      this.tracking ||
      this.destination ||
      this.tasks.length ||
      this.staging ||
      this.uploading
    )
      return false;
    this.tracking = true;
    this.controller = new AbortController();
    let destination;
    try {
      destination = await pick(this.controller.signal);
      if (this.controller.signal.aborted) return false;
    } finally {
      this.tracking = false;
      this.controller = null;
    }
    if (!destination || this.closed || this.paused || this.staging || this.uploading || this.tasks.length) return false;
    this.destination = destination;
    this.export = { x, y };
    this.wakePollers();
    this.progress('正在准备文件…', 0, 0);
    clearTimeout(this.expire);
    this.expire = setTimeout(() => {
      if (this.destination && !this.staging) {
        clearTimeout(this.idle);
        this.destination = null;
        this.export = null;
        this.notify('未收到虚拟机文件');
      }
    }, 120000);
    this.expire.unref();
    return true;
  }
  progress(message, done, total) {
    clearTimeout(this.idle);
    this.idle = setTimeout(() => {
      this.tasks = [];
      void this.abort();
      this.notify('传输已超时，已取消写入');
    }, 180000);
    this.idle.unref();
    this.notify(message, { done, total });
  }
  meter(stream, info, message) {
    stream.on('data', (b) => {
      info.bytes += b.length;
      const now = Date.now();
      if (!info.tick || now - info.tick > 85) {
        info.tick = now;
        this.progress(message, info.bytes, info.total);
      }
    });
  }
  async send(paths, mode, x = 0, y = 0) {
    if (!this.state().connected) throw Error('请检查虚拟机内的 Sanaka 增强功能');
    if (!paths.length) return false;
    if (this.tasks.length || this.staging || this.destination || this.tracking)
      throw Error('请等待上一次传输完成');
    this.progress('正在准备文件…', 0, 0);
    let files;
    try {
      files = await manifest(paths);
    } catch (error) {
      clearTimeout(this.idle);
      this.notify('无法读取所选文件');
      throw error;
    }
    if (this.closed || this.paused) return false;
    const total = files.reduce((sum, f) => sum + (f.stat.isFile() ? f.stat.size : 0), 0);
    this.tasks.push({ id: crypto.randomUUID(), mode, x, y, files, total, bytes: 0 });
    this.wakePollers();
    this.progress('发送到虚拟机', 0, total);
    return true;
  }
  wakePollers() {
    for (const wake of this.pollers) wake();
  }
  async handle(req, res) {
    const drive = req.method === 'GET' && req.url === '/drive' && this.drive;
    if (req.headers['x-sanaka'] !== this.secret || this.closed || (!drive && (this.paused || this.driveOnly))) {
      res.writeHead(403);
      return res.end();
    }
    if (drive) {
      res.setHeader('Cache-Control', 'no-store');
      return res.end(this.drive(req.headers));
    }
    this.last = Date.now();
    const [op, id, index] = req.url.slice(1).split('/');
    // Keep an idle request open. Drag and drop work wakes it immediately.
    if (op === 'poll') this.promises = req.headers['x-sanaka-drag'] === '1';
    if (req.method === 'POST' && (op === 'offer' || op === 'slice') && this.offer) {
      return this.offer.accept(req, res, op, id);
    }
    if (op === 'poll' && !this.offer?.command && !this.export && !this.hover?.resolve && !this.tasks.length) {
      await new Promise(resolve => {
        const wake = () => {
          clearTimeout(timer);
          res.off('close', wake);
          this.pollers.delete(wake);
          resolve();
        };
        const timer = setTimeout(wake, 850);
        this.pollers.add(wake);
        res.once('close', wake);
      });
      if (this.closed || this.paused || res.destroyed) return res.end();
    }
    const task = this.tasks[0];
    if (op === 'poll') {
      if (this.promises && this.offer?.command) {
        const command = this.offer.command;
        this.offer.command = null;
        return res.end(command);
      }
      if (this.export) {
        const { x, y } = this.export;
        this.export = null;
        return res.end(`export 0 ${x} ${y}`);
      }
      if (!task && this.hover?.resolve) {
        const h = this.hover;
        return res.end(`hover ${h.id} ${h.x} ${h.y}`);
      }
      if (!task) return res.end(this.clipboardEnabled ? '' : 'noclip');
      res.write([task.id, task.mode, task.x, task.y].join(' ') + '\n');
      for (const f of task.files) res.write((f.stat.isDirectory() ? 'd' : 'f') + ' ' + encode(f.name) + '\n');
      return res.end();
    }
    if (op === 'get' && task && task.id === id) {
      const f = task.files[Number(index)];
      if (!f?.stat.isFile()) throw Error();
      const h = await fsp.open(f.file, 'r');
      try {
        const now = await h.stat();
        if (
          (f.stat.dev !== 0 && now.dev !== f.stat.dev) ||
          now.ino !== f.stat.ino ||
          now.size !== f.stat.size ||
          now.mtimeMs !== f.stat.mtimeMs
        )
          throw Error();
        res.setHeader('Content-Length', now.size);
        const src = h.createReadStream();
        this.meter(src, task, '发送到虚拟机');
        await pipeline(src, res);
      } finally {
        await h.close();
      }
      return;
    }
    if (req.method !== 'POST') throw Error();
    if (op === 'hover') {
      const h = this.hover;
      if (h?.id === id) {
        h.valid = index === 'ok';
        h.resolve?.(h.valid);
        h.resolve = null;
      }
      return res.end();
    }
    if (op === 'cancel') {
      const active = !!this.staging || !!this.destination;
      await this.abort();
      if (active) this.notify('');
      return res.end();
    }
    if (op === 'done' && task && task.id === id) {
      this.tasks.shift();
      clearTimeout(this.idle);
      this.notify(index === 'ok' ? '已传到虚拟机' : '传输失败，请检查目标目录、同名文件和剩余空间');
      return res.end();
    }
    if (this.uploading) throw Error();
    this.uploading = true;
    try {
      if (op === 'begin') {
        if ((id === 'copy' && !this.clipboardEnabled) || this.staging || !['drag', 'copy'].includes(id) || !!this.destination !== (id === 'drag'))
          throw Error();
        const total = Number(index);
        if (!Number.isSafeInteger(total) || total < 0) throw Error();
        this.receiving = { mode: id, total, bytes: 0 };
        this.staging = await fsp.mkdtemp(path.join(this.destination || os.tmpdir(), '.Sanaka-in-'));
        this.batch = crypto.randomUUID();
        this.progress('接收虚拟机文件', 0, total);
        return res.end(this.batch);
      }
      if (!this.staging || this.batch !== id) throw Error();
      if (op === 'commit') {
        const info = this.receiving;
        if (index !== info.mode || info.bytes !== info.total) throw Error();
        const names = await fsp.readdir(this.staging);
        if (!names.length) throw Error();
        if (index === 'copy') {
          if (!this.clipboardEnabled) throw Error();
          await this.clipboard(names.map((n) => path.join(this.staging, n)));
          const previous = this.clipboardDir;
          this.clipboardDir = this.staging;
          this.staging = null;
          if (previous)
            void fsp.rm(previous, { recursive: true, force: true, maxRetries: 3 }).catch(() => {});
        } else {
          const dest = this.destination;
          for (const name of names) {
            const exists = await fsp.lstat(path.join(dest, name)).catch((e) => {
              if (e.code !== 'ENOENT') throw e;
            });
            if (exists) throw Error('同名文件');
          }
          for (const name of names) await fsp.rename(path.join(this.staging, name), path.join(dest, name));
          await fsp.rmdir(this.staging);
          this.staging = null;
        }
        clearTimeout(this.idle);
        this.destination = null;
        this.notify(index === 'copy' ? '文件已复制，可在本机粘贴' : '文件已保存到目标文件夹');
        return res.end();
      }
      if (op !== 'file' && op !== 'dir') throw Error();
      const file = path.join(this.staging, relative(req.headers['x-name']));
      if (op === 'dir') await fsp.mkdir(file);
      else {
        if (
          !Number.isSafeInteger(Number(req.headers['content-length'])) ||
          Number(req.headers['content-length']) > this.receiving.total - this.receiving.bytes
        )
          throw Error();
        this.meter(req, this.receiving, '接收虚拟机文件');
        await pipeline(req, fs.createWriteStream(file, { flags: 'wx', mode: 0o600 }));
      }
      res.end();
    } catch (e) {
      await this.abort();
      this.notify(
        e.message === '同名文件' ? '目标中有同名文件，已保留原文件' : '接收失败，请检查空间及目录权限'
      );
      throw e;
    } finally {
      this.uploading = false;
    }
  }
  async abort() {
    clearTimeout(this.idle);
    clearTimeout(this.expire);
    this.destination = null;
    this.export = null;
    const p = this.staging;
    this.staging = null;
    if (p) await fsp.rm(p, { recursive: true, force: true, maxRetries: 3 }).catch(() => {});
  }
  pause() {
    // Keep the port reserved while paused. The guest retries on this same boot channel.
    this.paused = true;
    this.wakePollers();
    this.last = 0;
    this.controller?.abort();
    this.offer?.close();
    this.hover?.resolve?.(false);
    this.hover = null;
    this.tasks = [];
    this.server.closeAllConnections();
    void this.abort();
    this.notify('文件传输已关闭');
  }
  stop() {
    this.closed = true;
    this.pause();
    this.server.close();
  }
}
// A separate loopback listener and firmware descriptor for each VM boot.
async function prepare(machine, dir, app, emit, driveOnly = false, platform = process.platform) {
  if (!['x86_64', 'i386'].includes(machine.system.arch) || !machine.network?.enabled ||
      machine.network.mode !== 'user' || !/^(pc|q35)(-|$)/.test(machine.system.machine_type)) return null;
  const id = machine.id;
  if (sessions.has(id)) throw Error('文件传输已在运行');
  const file = path.join(dir, `files-${crypto.randomUUID()}.bin`);
  const clearFile = () => fsp.unlink(file).catch(() => {});
  const transfer = new Transfer(
    (message, progress) => emit({ id, message, progress }),
    (paths) => clipboardFiles(app, paths)
  );
  // Only Windows has the native shell helper for CF_HDROP and drop target tracking.
  transfer.nativeShell = platform === 'win32' && !driveOnly;
  transfer.clipboardEnabled = transfer.nativeShell && !!machine.integration?.clipboard?.enabled;
  transfer.driveOnly = driveOnly;
  transfer.drive = (headers) => require('./SharedDirectory').drive(id, headers);
  transfer.clearFile = clearFile;
  sessions.set(id, transfer);
  const dispose = () => { if (sessions.get(id) === transfer) stop(id); };
  try {
    const { code } = await transfer.open();
    await fsp.writeFile(file, `${driveOnly ? 'SanakaDrive' : 'SanakaFiles'}:${code}`, { flag: 'wx', mode: 0o600 });
    return { args: ['-smbios', `type=11,path=${file.replaceAll('\\', '/').replaceAll(',', ',,')}`], clearFile, dispose };
  } catch (error) {
    dispose();
    throw error;
  }
}
function updateClipboard(id, enabled) {
  const transfer = sessions.get(id);
  if (transfer?.nativeShell && transfer.clipboardEnabled !== enabled) {
    transfer.clipboardEnabled = enabled;
    transfer.wakePollers();
  }
}
function stop(id) {
  const t = sessions.get(id);
  sessions.delete(id);
  t?.stop();
  void t?.clearFile();
}
async function request(q, app, runtime, startDrag) {
  const { id, action } = q;
  const t = sessions.get(id);
  if (action === 'filesStatus') return t && !t.paused ? t.state() : null;
  if (action === 'filesStop') {
    t?.pause();
    return null;
  }
  if (action === 'filesStart') {
    if (!t || (await runtime.getMachineState(id))?.status !== 'running' || sessions.get(id) !== t)
      throw Error('请启用用户网络，并完全关机后重新开机');
    t.paused = false;
    return t.state();
  }
  if (!t || t.paused) return false;
  if (action === 'filesCancelDrag') {
    if (t.offer && !t.offer.started) t.offer.close();
    return true;
  }
  if (action === 'filesPaste') return t.clipboardEnabled && t.send(await clipboardFiles(app), 'paste');
  if ([q.x, q.y].every((v) => Number.isFinite(v) && v >= 0 && v <= 1)) {
    if (action === 'filesHover') return t.check(q.x, q.y);
    if (action === 'filesDrag') {
      if (t.nativeShell) return t.drag(q.x, q.y, signal => track(app, signal));
      return startDrag ? t.nativeDrag(q.x, q.y, startDrag) : false;
    }
    if (action === 'filesDrop' && Array.isArray(q.paths) && !q.paths.some(require('./NativeDrag').isDragSource) && (await t.check(q.x, q.y, true)))
      return t.send(q.paths, 'drop', q.x, q.y);
  }
  return false;
}
module.exports = {
  prepare,
  updateClipboard,
  Transfer,
  manifest,
  request,
  stop,
  stopAll: () => {
    for (const id of sessions.keys()) stop(id);
  }
};
