import {describe,it,expect,vi} from 'vitest';
import {manager,parseDevices} from './PhysicalUsb';

function setup(){
  const devices=[{key:'disk',name:'Example SSD',remember:'unique',bus:3,addr:7,speed:3}];
  const attached=new Set();
  const execute=vi.fn(async(cmd,a)=>{
    if(cmd==='device_add')attached.add(a.id);
    if(cmd==='qom-get')return attached.has(a.path.split('/').pop());
    if(cmd==='device_del')attached.delete(a.id);
    if(cmd==='qom-list')return Array.from(attached,name=>({name}));
  });
  const record={status:'running',qmpClient:{execute},usbController:'snehci.0'};
  const runtime={registry:new Map([['vm',record]])};
  const usb=manager(async()=>devices);
  return {devices,execute,record,attached,request:op=>usb.request(runtime,{id:'vm',op,key:'disk'})};
}
describe('USB passthrough',()=>{
  it.each(['linux','darwin'])('keeps %s device identity when the guest takes ownership',platform=>{
    const row={vid:123,pid:456,addr:5,bus:2,speed:3,name:'Samsung Disk T7',serial:'usb-42',access:0};
    const parse=overrides=>parseDevices(JSON.stringify({...row,...overrides})+'\n',platform)[0];
    const dev=parse({});
    expect(dev.name).toBe(row.name);expect(dev.remember).toHaveLength(64);
    expect(JSON.stringify(dev)).not.toContain(row.serial);
    expect(parse({serial:'',name:'',access:-6}).key).toBe(dev.key);
    expect(parse({addr:6}).remember).toBe(dev.remember);
    expect(parse({serial:''}).remember).toBe('');
    expect(parse({access:-3}).reason).toContain('权限');
    expect(()=>parse({bus:0})).toThrow();expect(()=>parse({addr:0})).toThrow();
  });
  it('retains Windows driver checks and device identifiers',()=>{
    const row={vid:123,pid:456,bus:2,addr:3,instance:'USB\\device\\unique',driver:'WinUSB'};
    expect(parseDevices(JSON.stringify(row),'win32')[0].reason).toBe('');
    expect(parseDevices(JSON.stringify({...row,driver:'USBSTOR'}),'win32')[0].reason).toContain('WinUSB');
  });
  it('uses an exact bus/address and leaves shared storage alone',async()=>{
    const {request,attached,execute}=setup();attached.add('sanakausb');
    await request('guest');await request('guest');
    expect(execute).toHaveBeenCalledWith('device_add',expect.objectContaining({driver:'usb-host',bus:'snehci.0',hostbus:3,hostaddr:7}));
    expect(attached.size).toBe(2);
    expect((await request('list'))[0].attached).toBe(true);
    await request('host');expect([...attached]).toEqual(['sanakausb']);
  });
  it('prunes unplugged devices and rejects stale requests',async()=>{
    const {request,devices,attached}=setup();await request('guest');devices.pop();
    expect(await request('list')).toEqual([]);expect(attached.size).toBe(0);
    await expect(request('guest')).rejects.toThrow(/拔出/);
  });
  it('refuses unavailable drivers and rolls back a failed attachment',async()=>{
    const {request,devices,execute,record}=setup();devices[0].reason='driver';
    await expect(request('guest')).rejects.toThrow('driver');expect(execute).not.toHaveBeenCalled();
    devices[0].reason='';execute.mockRejectedValueOnce(Error('unavailable'));
    await expect(request('guest')).rejects.toThrow('unavailable');
    expect(record.physicalBusy).toBe(false);expect(record.physicalUsb.size).toBe(0);
  });
});
