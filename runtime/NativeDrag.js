const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const { spawn } = require('node:child_process');
const { createInterface } = require('node:readline');
const { once } = require('node:events');
const mounts = new Set();

function isDragSource(file) {
  const full = path.resolve(file);
  for (const root of mounts) if (full === root || full.startsWith(root + path.sep)) return true;
  return false;
}

// AppKit supplies the final, possibly renamed URL for each promised root.
// Create exclusively. On error only remove files and empty directories we made.
async function writePromise(offer, index, destination) {
  const root = offer.roots[index];
  if (!root || !path.isAbsolute(destination)) throw Error('Invalid file promise');
  const created = [];
  offer.writing = (offer.writing || 0) + 1;
  try {
    for (const entry of offer.groups.get(root.name)) {
      offer.signal.throwIfAborted();
      const file = entry === root ? destination : path.join(destination, entry.name.slice(root.name.length+1));
      if (entry.dir) {
        await fs.mkdir(file, {mode:0o700});
        created.push([file,true]);
        continue;
      }
      const handle = await fs.open(file, 'wx', 0o600);
      created.push([file,false]);
      try {
        for (let offset=0; offset<entry.size;) {
          const data = await offer.read(entry.index, offset, Math.min(1048576, entry.size-offset));
          offer.signal.throwIfAborted();
          await handle.writeFile(data);
          offset += data.length;
        }
      } finally { await handle.close(); }
    }
  } catch (error) {
    for (const [file,dir] of created.reverse()) await (dir ? fs.rmdir(file) : fs.unlink(file)).catch(() => {});
    throw error;
  } finally { offer.writing--; }
}

function macDrag(offer, win, bridge) {
  let timer, completed = 0;
  const expire = () => {
    clearTimeout(timer);
    timer = setTimeout(() => offer.writing ? expire() : offer.close(), 180000);
    timer.unref();
  };
  const session = bridge.begin(win.getNativeWindowHandle(), JSON.stringify(offer.roots.map(({name,dir}) => ({name,dir}))),
    (index, destination, done) => {
      if (index < 0) { offer.close(); return; }
      writePromise(offer, index, destination).then(() => {
        done(true);
        if (++completed === offer.roots.length) offer.close('文件已保存到目标文件夹');
      }, error => {
        done(false);
        offer.close(error.code === 'EEXIST' ? '目标中有同名文件，已保留原文件' : '未能保存文件，请检查连接和目标目录');
      });
    });
  if (!session) { offer.close(); return; }
  offer.started = true;
  expire();
  offer.signal.addEventListener('abort', () => { clearTimeout(timer); bridge.end(session); }, {once:true});
}

// Keep a private mount alive after the drop: file managers open the URI later,
// and may open multiple files in succession. Never recursively delete a mount.
async function linuxDrag(offer, win, app, helper, iconFallback) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'sanaka-drag-'));
  if (offer.signal.aborted) { await fs.rmdir(root); return; }
  const proc = spawn(helper, [root], {stdio:['pipe','pipe','pipe']});
  mounts.add(root);
  let idle, opened = 0;
  let ready, fail;
  const mounted = new Promise((resolve,reject) => { ready=resolve; fail=reject; });
  // A failed spawn can close stdin before a large manifest finishes draining.
  mounted.catch(() => {});
  const failed = () => {
    fail(Error('Cannot mount drag source'));
    if (!offer.signal.aborted) offer.close('无法读取拖出文件，请检查 Linux FUSE 3 和设备权限');
  };
  const reset = (ms=90000) => {
    clearTimeout(idle);
    idle = setTimeout(() => offer.close(), ms);
    idle.unref();
  };
  const stop = () => {
    clearTimeout(idle);
    proc.stdin.destroy();
    setTimeout(() => {
      if (proc.exitCode == null && !proc.signalCode) proc.kill('SIGTERM');
    }, 2000).unref();
    fail(Error('Drag cancelled'));
  };
  offer.signal.addEventListener('abort',stop,{once:true});
  proc.once('error',failed);
  proc.stdin.on('error',failed);
  proc.stderr.resume();
  proc.once('close', () => {
    mounts.delete(root);
    offer.signal.removeEventListener('abort',stop);
    clearTimeout(idle);
    void fs.rmdir(root).catch(() => {});
    if (!offer.signal.aborted) failed();
  });
  const lines = createInterface({input:proc.stdout});
  lines.on('line', line => {
    if (offer.signal.aborted) return;
    if (line === 'READY') { clearTimeout(timeout); ready(); return; }
    if (line === 'LOCALE') { offer.close('请使用 UTF-8 系统语言环境后再拖出含中文等字符的文件'); return; }
    if (line === 'OPEN' || line === 'CLOSE') {
      opened += line === 'OPEN' ? 1 : -1;
      offer.writing = opened;
      reset(opened ? 180000 : 90000);
      return;
    }
    const m = /^READ (\d+) (\d+) (\d+)$/.exec(line);
    if (!m) return failed();
    reset(180000);
    offer.read(+m[1],+m[2],+m[3]).then(data => {
      if (!offer.signal.aborted) proc.stdin.write(data);
    }).catch(failed);
  });
  const timeout = setTimeout(failed, 10000);
  try {
    proc.stdin.write(`${offer.entries.length}\n`);
    for (const item of offer.entries) {
      if (!proc.stdin.write(`${+item.dir} ${item.size} /${item.name}\n`)) {
        await once(proc.stdin,'drain',{signal:offer.signal});
      }
    }
    await mounted;
    if (offer.signal.aborted) return;
    const files = offer.roots.map(item => path.join(root,item.name));
    const icon = await app.getFileIcon(files[0],{size:'normal'}).catch(() => null);
    if (offer.signal.aborted || win.isDestroyed()) { offer.close(); return; }
    offer.started = true;
    reset(180000);
    win.webContents.startDrag({files, file:files[0], icon:icon && !icon.isEmpty() ? icon : iconFallback});
    if (!offer.signal.aborted) reset(opened ? 180000 : 90000);
  } finally { clearTimeout(timeout); }
}

function startDrag(offer, win, app, iconFallback) {
  if (!win || win.isDestroyed()) { offer.close(); return; }
  const base = app.isPackaged ? process.resourcesPath : path.join(__dirname,'../release/native');
  if (process.platform === 'darwin') return macDrag(offer, win, require(path.join(base,'sanaka-drag.node')));
  return linuxDrag(offer, win, app, path.join(base,'sanaka-drag'), iconFallback);
}
module.exports = {startDrag, writePromise, linuxDrag, macDrag, isDragSource};
