const fs = require('node:fs/promises');
const { createReadStream, createWriteStream, constants } = require('node:fs');
const { pipeline } = require('node:stream/promises');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const exec = require('node:util').promisify(require('node:child_process').execFile);
const { DiskSession } = require('./DiskSession');
const { SUPPORTED_IMAGE_FORMATS } = require('./DiskImageService');
const payload = 4 << 20;
const operations = new Set(['inspect','list','create','format','resize','delete','mkdir','rename','remove','import','export','exportImage','trash','drag']);
const readOnly = new Set(['inspect','list','export']);
const busy = new Set();
const key = file => process.platform === 'win32' ? file.toLowerCase() : file;
const available = new Set();
async function register(file) {
  const actual = await fs.realpath(file).catch(() => null);
  if (actual) available.add(key(actual));
}
function isEditing(file) { return busy.has(key(file)); }
const fail = error => ({ok:false, error});
const run = (exe, args, cwd) => exec(exe, args, { cwd, windowsHide:true, timeout:1800000, maxBuffer:8<<20 });
async function transfer(source,destination,length,stage,report){
  let last=0;
  report(stage,0);
  await pipeline(source,async function* (chunks){
    let done=0;
    for await(const chunk of chunks){
      yield chunk;
      done+=chunk.length;
      const pct=Math.floor(done*100/length);
      if(pct>last){report(stage,Math.min(100,pct));last=pct;}
    }
    if(done!==length)throw new Error('File changed');
  },destination);
}
let session, running=false, closing=false;
function close() {
  if(running){closing=true;return;}
  session?.close();session=null;closing=false;
}
async function execute(exe,assets,...args){
  if(running)throw new Error('busy');
  running=true;
  try {
    if(!session||session.dead)session=new DiskSession(exe,assets);
    await session.transaction(...args);
  } catch(e){closing=true;throw e;}
  finally{running=false;if(closing)close();}
}

// No guest filesystems are mounted on the host. Only the exchange buffer and
// one image are visible in the maintenance VM. Publish writes by atomic rename.
async function operate({file, request, binaries, assets, input, output, isBusy, report=()=>{}}) {
  const op = request.op;
  const image = await fs.realpath(file);
  const id = key(image);
  if (await isBusy() || busy.has(id)) return fail('busy');
  if (!operations.has(op) || !/\.(qcow2?|vdi|vhd|vpc|img|raw|qed|vmdk)$/i.test(image)) return fail('unsupported');
  busy.add(id);
  const work = path.join(path.dirname(image),`.sanaka-${randomUUID()}.part`);
  const exchange = `${work}.buffer`;
  try {
    report('check',4);
    const original = await fs.stat(image);
    if (!original.isFile() || original.nlink !== 1) return fail('unsupported');
    const inspect = async name => JSON.parse((await run(binaries.qemuImg.path, ['info','--output=json',name])).stdout);
    const info = await inspect(image);
    const fmt = info.format;
    if (!SUPPORTED_IMAGE_FORMATS.includes(fmt) || info.encrypted || info['backing-filename'] || JSON.stringify(info).includes('"data-file"')) return fail('unsupported');
    if (op === 'exportImage') {
      await transfer(createReadStream(image),createWriteStream(output,{flags:'wx'}),original.size,'saveimage',report);
      return {ok:true};
    }
    const write = !readOnly.has(op);
    if (write && (info.snapshots?.length || (fmt === 'vmdk' && info['format-specific']?.data?.['create-type'] !== 'monolithicSparse'))) return fail('snapshot');
    if (write) {
      report('copy',0);
      await fs.copyFile(image,work,constants.COPYFILE_EXCL | constants.COPYFILE_FICLONE);
      report('copy',100);
    }
    const alias=!write && process.platform==='win32' && /[^\x00-\x7f]/.test(path.basename(image));
    if (alias) await fs.link(image,work);
    const data = {...request};
    if (op === 'import') {data.name=path.basename(input);data.bytes=(await fs.stat(input)).size;}
    const length = ['import','export'].includes(op) ? data.bytes : 0;
    if (!Number.isSafeInteger(length) || length < 0 || length > info['virtual-size']) return fail('size');
    const buffer = await fs.open(exchange,'wx+',0o600);
    try {
      const json=JSON.stringify(data);
      if (Buffer.byteLength(json)>=65536) return fail('path');
      await buffer.truncate(payload+Math.ceil(length/512)*512);
      await buffer.write(json);
    } finally { await buffer.close(); }
    if (op==='import') await transfer(createReadStream(input),createWriteStream(exchange,{flags:'r+',start:payload}),length,'readfile',report);
    await execute(binaries.x86_64.path,assets,write||alias?work:image,fmt,!write,exchange,report);
    const reply = await fs.open(exchange,'r');
    let result;
    try {
      const b=Buffer.alloc(payload); await reply.read(b);
      const end=b.indexOf(10); if(end<1)return fail('operation');
      result=JSON.parse(b.toString('utf8',0,end));
    } finally { await reply.close(); }
    if (result.ok!==true) return fail(result.error || 'operation');
    if (op==='export') {
      if (length) await transfer(createReadStream(exchange,{start:payload,end:payload+length-1}),createWriteStream(output,{flags:'wx'}),length,'savefile',report);
      else await fs.writeFile(output,'',{flag:'wx'});
    }
    if (write) {
      const after=await inspect(work), current=await fs.stat(image);
      if (after.format!==fmt || after['virtual-size']!==info['virtual-size'] || current.ino!==original.ino || current.mtimeMs!==original.mtimeMs || current.size!==original.size || await isBusy()) return fail('changed');
      await fs.rename(work,image);
    }
    return result;
  } finally {
    busy.delete(id);
    await Promise.all([exchange,work].map(p=>fs.unlink(p).catch(()=>{})));
  }
}

function handler({app,dialog,shell,manager,icon}) {
  return async (event,{file,request})=>{
    try {
      if (!operations.has(request.op) || !path.isAbsolute(file)) return fail('unsupported');
      const image=await fs.realpath(file);
      if (!/\.(qcow2?|vdi|vhd|vpc|img|raw|qed|vmdk)$/i.test(image) || !(await fs.stat(image)).isFile()) return fail('unsupported');
      if (!available.has(key(image))) return fail('unsupported');
      const isBusy=()=>manager().isDiskInUse(image);
      if(await isBusy() || isEditing(image))return fail('busy');
      if (request.op==='drag') { event.sender.startDrag({file:image,icon:icon()});return {ok:true}; }
      if (request.op==='trash') {
        const answer=await dialog.showMessageBox({type:'warning',buttons:['取消','移到回收站'],defaultId:0,cancelId:0,message:'删除整个镜像文件？',detail:image});
        if(answer.response!==1)return fail('cancel');
        if(await isBusy() || isEditing(image))return fail('busy');
        busy.add(key(image));
        try {
          await shell.trashItem(image);available.delete(key(image));return {ok:true};
        } finally { busy.delete(key(image)); }
      }
      let input,output;
      if (request.op==='import') {
        const selected=await dialog.showOpenDialog({properties:['openFile']});
        if(selected.canceled)return fail('cancel');input=selected.filePaths[0];
      }
      if (['export','exportImage'].includes(request.op)) {
        const selected=await dialog.showSaveDialog({defaultPath:path.basename(request.op==='export'?request.name:image)});
        if(selected.canceled)return fail('cancel');output=selected.filePath;
      }
      const {binaries}=await manager().getRuntimeEnvironment();
      const report=(stage,percent)=>{
        if(!event.sender.isDestroyed())event.sender.send('disks:progress',{stage,percent});
      };
      return await operate({file:image,request,binaries,assets:path.join(app.isPackaged?process.resourcesPath:app.getAppPath(),'firmware/disk'),input,output,isBusy,report});
    }catch(e){return fail(e.code==='EEXIST'?'exists':e.code==='ENOSPC'?'space':'operation');}
  };
}
module.exports={handler,operate,register,isEditing,close};
