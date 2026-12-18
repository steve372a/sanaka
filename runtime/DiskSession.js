const { spawn } = require('node:child_process');
const { createInterface } = require('node:readline');
const path = require('node:path');
const { setTimeout: delay } = require('node:timers/promises');
const { resolveQemuShareDir } = require('./QemuHost');

// Private stdio QMP. No listening socket and no host disk stays attached between requests.
class DiskSession {
  constructor(exe, assets) {
    const share = resolveQemuShareDir(exe);
    this.child = spawn(exe, [...(share ? ['-L',share] : []), '-nodefaults','-display','none','-nic','none',
      '-cpu','max','-m','256','-no-reboot','-kernel',path.join(assets,'linux'),'-initrd',path.join(assets,'initrd'),
      '-append','quiet panic=1 console=ttyS0,115200','-device','virtio-scsi-pci,id=hba',
      '-chardev','ringbuf,id=events,size=65536','-serial','chardev:events','-qmp','stdio'],
    {windowsHide:true, stdio:['pipe','pipe','ignore']});
    const abort = () => { this.dead=true; this.pending?.reject(new Error('Maintenance stopped')); };
    this.child.once('error',abort);
    this.child.once('exit',abort);
    this.child.stdin.on('error',abort);
    this.partial='';
    createInterface({input:this.child.stdout}).on('line',line=>{
      let msg;
      try { msg=JSON.parse(line); } catch { return; }
      if (!this.pending) return;
      if (msg.error) this.pending.reject(new Error(msg.error.desc));
      else if ('return' in msg) this.pending.resolve(msg.return);
    });
  }
  async qmp(execute,args={}) {
    if(this.dead) throw new Error('Maintenance stopped');
    let timer;
    try {
      return await new Promise((resolve,reject)=>{
        this.pending={resolve,reject};
        timer=setTimeout(()=>reject(new Error('Maintenance timed out')),15000);
        this.child.stdin.write(JSON.stringify({execute,arguments:args})+'\n');
      });
    } finally { clearTimeout(timer); this.pending=null; }
  }
  async wait(stage,report,limit=45000) {
    const deadline=Date.now()+limit;
    while(Date.now()<deadline) {
      const lines=(this.partial+await this.qmp('ringbuf-read',{device:'events',size:65536})).split('\n');
      this.partial=lines.pop().slice(-100);
      for(const line of lines){
        const m=/^SN ([a-z]+) (\d+)$/.exec(line.trim());
        if(!m) continue;
        if(m[1]==='failed')throw new Error('Exchange failed');
        if(m[1]!=='ready'||stage!=='ready')report(m[1],Number(m[2]));
        if(m[1]===stage)return;
      }
      await delay(55);
    }
    throw new Error('Maintenance timed out');
  }
  async transaction(image,format,readonly,exchange,report) {
    if(!this.booted){
      report('boot',16);
      await this.qmp('qmp_capabilities');
      await this.wait('ready',report);
      this.booted=true;
    }
    report('attach',25);
    for(const i of [0,1]){
      await this.qmp('blockdev-add',{'node-name':`vol${i}`,driver:i?'raw':format,
        file:{driver:'file',filename:i?exchange:image},'read-only':!i&&readonly});
      await this.qmp('device_add',{driver:'scsi-hd',bus:'hba.0','scsi-id':i,lun:0,drive:`vol${i}`,id:`unit${i}`});
    }
    await this.wait('done',report,1800000);
    for(const i of [1,0])await this.qmp('device_del',{id:`unit${i}`});
    await this.wait('ready',report);
    for(const i of [1,0])await this.qmp('blockdev-del',{'node-name':`vol${i}`});
    report('verify',95);
  }
  close(){ if(this.child.exitCode===null)this.child.kill(); }
}
module.exports={DiskSession};
