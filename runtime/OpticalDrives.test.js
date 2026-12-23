import { describe, expect, it, vi } from 'vitest';
import { opticalDrives } from './OpticalDrives';

function setup() {
  const blocks = new Map([['cd0',{file:'original.iso',ro:true}]]);
  const qmpClient={
    queryBlock:async()=>Array.from(blocks,([device,inserted])=>({device,inserted,removable:true})),
    humanMonitorCommand:vi.fn(async command=>{
      if (command.startsWith('drive_add')) blocks.set(command.match(/id=(sncd\d+)/)[1],null);
      else blocks.delete(command.split(' ')[1]);
      return 'OK\r\n';
    }),
    execute:vi.fn(async (cmd,args)=>{
      if(cmd==='device_add' && args.bus==='snehci.0')throw new Error('ports occupied');
      if(cmd==='device_del')blocks.delete(args.id.slice(3));
      if(cmd==='eject')blocks.set(args.device,null);
      if(cmd==='blockdev-change-medium')blocks.set(args.device,{file:args.filename,ro:args['read-only-mode']==='read-only'});
    })
  };
  const record={qmpClient,usbController:'snehci.0',machine:{media:{iso:'original.iso'}}};
  return {qmpClient,blocks,run:(op,slot,file)=>opticalDrives(record,op,slot,file,async p=>p)};
}
describe('live optical drives',()=>{
  it('adds beyond four, isolates each ISO, clears removed drives and keeps the original',async()=>{
    const {blocks,run}=setup();
    for(let i=1;i<=12;i++){
      await run('add');await run('mount',`sncd${i}`,`光盘, ${i}.iso`);
    }
    expect(await run('list')).toHaveLength(13);
    await run('eject','sncd4');expect(blocks.get('sncd4')).toBeNull();
    expect(blocks.get('sncd5')).toEqual({file:'光盘, 5.iso',ro:true});
    for(let i=1;i<=12;i++)await run('remove',`sncd${i}`);
    expect(await run('list')).toEqual([{slot:'cd0',name:'original.iso'}]);
  });
  it('rejects foreign targets and primary removal before issuing a device command',async()=>{
    const {qmpClient,run}=setup();
    for(const slot of ['cd0','sncd1','drive0','sanakashare'])await expect(run('remove',slot)).rejects.toThrow();
    expect(qmpClient.execute).not.toHaveBeenCalled();
  });
  it('removes an unattached backend on bus failure',async()=>{
    const {qmpClient,run,blocks}=setup();qmpClient.execute.mockRejectedValue(new Error('full'));
    await expect(run('add')).rejects.toThrow('full');expect([...blocks.keys()]).toEqual(['cd0']);
  });
});
