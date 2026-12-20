const { spawn, execFileSync } = require('node:child_process');
const { once } = require('node:events');
const { createInterface } = require('node:readline');
const { performance } = require('node:perf_hooks');
const path = require('node:path');
const fs = require('node:fs');
const active = new Map();
const finishing = new Map();
const { randomUUID } = require('node:crypto');
function drive() { return '-'; } // Older Tools clients may still poll this route.
function liveExit(item) {
  let timer;
  const timeout=new Promise(resolve=>{timer=setTimeout(()=>resolve(1),14000);});
  return Promise.race([item.done,timeout]).finally(()=>clearTimeout(timer));
}
function stop(id, vmExited=false) {
  const item = active.get(id);
  if (vmExited && item) item.exited=true;
  if (!item || finishing.has(id)) return finishing.get(id) || Promise.resolve();
  const idle = item.info?.state==='idle';
  const retry = item.live && item.ended && item.info?.state==='offline' && !vmExited;
  if (item.live && item.info) item.info.state='detaching';
  if (!item.child.stdin.writableEnded) item.child.stdin.end(item.info ? 'sync\n' : 'cancel\n');
  const pending = (item.live?liveExit(item):item.done).then(async code => {
    if (item.live) {
      if (retry && code !== 3 && code !== 0 && !item.exited) {
        const check=spawn(item.exe,['--detach',item.port,item.info.drive],{windowsHide:true,stdio:'ignore'});
        if (await once(check,'close').then(([c])=>c===0,()=>false)) code=3;
      }
      if (code!==0 && item.unmounted && item.ended) code=3;
      if (code!==0 && code!==3 && item.info && !item.exited) {
        item.info.state='offline';
        throw Error(item.unmounted?'盘符已卸载，写回尚未完成。请稍后重试。':`未能确认 ${item.info.drive} 已卸载。请检查增强功能后重试断开。`);
      }
      if (code!==0 && item.info && !(item.exited && idle)) throw Error(`部分改动可能未写回。请在虚拟机中检查 ${item.info.recovery || '%TEMP% 下的 Sanaka- 目录'}，备份需要的文件。`);
      return;
    }
    if (code !== 0 && item.info) throw Error(`U 盘未能完全同步。已保留镜像 ${item.image}`);
  }).finally(()=>{
    finishing.delete(id);
    if (active.get(id)===item && (item.exited || item.info?.state!=='offline')) active.delete(id);
  });
  finishing.set(id,pending);
  return pending;
}
function unavailable(record) {
  record.diskAllowedAt = performance.now()+3000;
  return {drive:'unavailable'};
}
async function probe(app,record) {
  record.diskAllowedAt = undefined;
  if (!record.livePort) return unavailable(record);
  const child = spawn(executable(app), ['--probe',String(record.livePort)],{windowsHide:true,stdio:['ignore','pipe','ignore']});
  let answer = '';
  child.stdout.on('data', chunk => {answer+=chunk;});
  const ok = await once(child,'close').then(([code])=>code===0 && answer.trim()==='READY',()=>false);
  if (answer.trim()==='UPDATE') throw Error('请在虚拟机中运行新版 Sanaka 增强功能光盘的 setup.exe，更新后再开启共享。');
  return ok ? {drive:'ready'} : unavailable(record);
}
async function liveShare(id,app,record,dir,readonly) {
  if (!record.livePort) return unavailable(record);
  const child = spawn(executable(app), ['--live',String(record.livePort),dir,readonly?'ro':'rw'],
    {windowsHide:true,stdio:['pipe','pipe','ignore']});
  child.stdin.on('error',()=>{});
  const done = once(child,'close').then(([code])=>code).catch(()=>1);
  const item = {child,done,live:true,exe:executable(app),port:String(record.livePort)};
  active.set(id,item);
  const lines = createInterface({input:child.stdout});
  const ready = new Promise(resolve => lines.on('line', line=>{
    if (/^READY [D-Z]:$/.test(line)) {
      item.info={drive:line.slice(6),name:path.basename(dir),location:dir,readonly:!!readonly,state:'busy'};
      resolve(true);
    } else if (item.info && /^RECOVERY \{[a-f0-9-]{36}\}$/i.test(line)) {
      item.info.recovery='%TEMP%\\Sanaka-'+line.slice(9);
    } else if (item.info && line==='UNMOUNTED') {
      item.unmounted=true;item.info.state='saving';
    } else if (item.info && !finishing.has(id)) item.info.state=line==='IDLE'?'idle':'busy';
  }));
  if (!await Promise.race([ready,done.then(()=>false)]) || active.get(id)!==item) {
    if (active.get(id)===item) await stop(id);
    return unavailable(record);
  }
  record.usbMounted=true;
  done.then(()=>{
    item.ended=true;
    if (active.get(id)===item && !finishing.has(id)) item.info.state='offline';
  });
  return item.info;
}
function executable(app) {
  const name = process.platform === 'win32' ? 'sanaka-folder.exe' : 'sanaka-folder';
  if (app.isPackaged) return path.join(process.resourcesPath, name);
  const base = path.resolve(__dirname, '..'),
    exe = path.join(process.env.SANAKA_BUILD_DIR || path.join(base, 'release'), name);
  if (!fs.existsSync(exe)) {
    const go = path.join(base, 'release', 'go', 'bin', process.platform === 'win32' ? 'go.exe' : 'go');
    execFileSync(fs.existsSync(go) ? go : 'go', ['build', '-o', exe, '.'], {
      cwd: path.join(base, 'folder'),
      windowsHide: true
    });
  }
  return exe;
}
async function folder({ id, action, readonly }, app, dialog, win, runtime) {
  const current = active.get(id);
  if (action === 'shareStatus') return current?.info || null;
  if (action === 'shareOpen') {
    if (!current?.info) throw Error('共享盘尚未连接');
    return current.info;
  }
  if (action === 'shareReveal') {
    const dir=current?.info?.location;
    if (!dir || !(await fs.promises.stat(dir)).isDirectory() || await fs.promises.realpath(dir)!==dir || await require('electron').shell.openPath(dir)) throw Error('无法打开共享文件夹');
    return current.info;
  }
  const record = runtime.registry.get(id);
  if (!record?.qmpClient || record.status !== 'running') throw Error('虚拟机未运行');
  if (record.snapshotBusy || record.usbBusy || record.physicalBusy) throw Error('正在操作磁盘，请稍后重试');
  const qmp = record.qmpClient;
  record.usbBusy = true;
  try {
    if ((action==='shareProbe'||action==='shareStart')&&!current) return await probe(app,record);
    if (action === 'shareStop') {
      if (!current) return null;
      if (current.live) {
        try { await stop(id); } finally { record.usbMounted=active.has(id); }
        return null;
      }
      if (!current.detaching) {
        await qmp.execute('device_del', {id:'sanakausb'});
        current.detaching = true;
      }
      for (let i = 0; ; i++) {
        try { await qmp.execute('blockdev-del', {'node-name':'sanakashare'}); break; }
        catch (e) { if (i >= 40) throw e; await new Promise(r=>setTimeout(r,50)); }
      }
      record.usbMounted = false;
      await stop(id);
      return null;
    }
    if (!['shareDisk','shareLive'].includes(action) || current) throw Error('请先断开已有共享');
    const disk=action==='shareDisk';
    if (disk && !(record.diskAllowedAt && performance.now()>=record.diskAllowedAt)) throw Error('请先确认虚拟磁盘共享提示');
    record.diskAllowedAt=undefined;
    await finishing.get(id);
    let dir;
    for (;;) {
      const picked = await dialog.showOpenDialog(win, {title:disk?'选择要放入 U 盘的文件夹':'选择实时共享文件夹',properties:['openDirectory','createDirectory']});
      if (picked.canceled || !picked.filePaths[0]) return null;
      dir=await fs.promises.realpath(picked.filePaths[0]);
      if (path.parse(dir).root === dir) throw Error('请选择一个子文件夹');
      const choice=await dialog.showMessageBox(win,{type:'question',message:'共享这个文件夹？',
        detail:dir+'\n\n'+(readonly?'只读':disk?'可读写，断开时会写回修改和删除。':'可读写，修改和删除会双向同步。'),
        buttons:['开启共享','重新选择','取消'],defaultId:0,cancelId:2});
      if(choice.response===0) break;
      if(choice.response!==1) return null;
    }
    if (runtime.registry.get(id) !== record || record.status !== 'running') throw Error('虚拟机状态已变更');
    const image = path.join(app.getPath('userData'),`usb-${randomUUID()}.img`);
    if (!path.relative(dir,image).startsWith('..') && !path.isAbsolute(path.relative(dir,image))) throw Error('请选择独立的交换文件夹');
    if (!disk) return await liveShare(id,app,record,dir,readonly);
    const child = spawn(executable(app), ['--usb',dir,image,readonly?'ro':'rw'], {windowsHide:true,stdio:['pipe','pipe','ignore']});
    child.stdin.on('error',()=>{});
    const done = once(child,'close').then(([code])=>code).catch(()=>1);
    const item = {child,done,image}; active.set(id,item);
    try {
      const ready = await Promise.race([once(child.stdout,'data'),done.then(()=>[])]);
      if (String(ready[0]).trim() !== 'READY' || active.get(id)!==item) throw Error('无法创建 U 盘，请检查空间、文件名、链接和单文件大小');
      await qmp.execute('blockdev-add',{driver:'raw','node-name':'sanakashare','read-only':!!readonly,file:{driver:'file',filename:image}});
      try { await qmp.execute('device_add',{driver:'usb-storage',id:'sanakausb',drive:'sanakashare',removable:true}); }
      catch (error) { await qmp.execute('blockdev-del',{'node-name':'sanakashare'}); throw error; }
      record.usbMounted = true;
      return item.info = {drive:'usb',readonly:!!readonly,name:path.basename(dir),location:dir};
    } catch (e) { if (active.get(id)===item) await stop(id); throw e; }
  } finally { record.usbBusy = false; }
}
module.exports = { executable, drive, folder, stop,
  pending: () => active.size + finishing.size,
  stopAll: () => Promise.allSettled([...new Set([...active.keys(), ...finishing.keys()])].map(id=>stop(id,true))) };
