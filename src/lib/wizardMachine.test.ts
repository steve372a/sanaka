import { afterEach, describe, expect, it, vi } from 'vitest';
import { initialWizard, prepareWizardMachine, selectAccelerator, selectArchitecture } from './wizardMachine';

import { importedDisk, plannedDisk } from './imageDraft';
const base = initialWizard({ cpu: 8, maxCpu: 8, ram: 16, maxRam: 16 });
const disk = { ...base, name: 'System', source: 'disk' as const, disks:[importedDisk('E:/OS.img',base.bus,true)] };
afterEach(() => vi.unstubAllGlobals());

describe('desktop creation wizard', () => {
  it('only applies video memory to the x86 SVGA 3D device', async () => {
    const vram = 256;
    expect((await prepareWizardMachine({...disk, vram}, 'tcg')).display.vram_mb).toBeUndefined();
    const vm = await prepareWizardMachine({...disk, graphics:true, vram}, 'mttcg');
    expect(vm.display).toMatchObject({ gpu:'vmvga', vram_mb:vram });
    const arm = await prepareWizardMachine(selectArchitecture({...disk, vram}, 'aarch64'), 'tcg');
    expect(arm.display.vram_mb).toBeUndefined();
  });
  it('requires a verified accelerator and respects forced emulation', () => {
    expect(selectAccelerator(base, undefined)).toBe('mttcg');
    expect(selectAccelerator(base, 'whpx')).toBe('whpx');
    expect(selectAccelerator({...base, automatic:false, cpu:1}, 'whpx')).toBe('tcg');
  });
  it('keeps an existing disk external unless copying is requested', async () => {
    const vm = await prepareWizardMachine(disk, 'tcg');
    expect(vm.disks[0]).toMatchObject({path:'E:/OS.img', storage_mode:'external', format:'raw'});
    expect(vm.system.boot_order).toBe('disk');
    expect(vm.media.iso).toBe('');
  });
  it('flattens an independent disk into the new machine workspace', async () => {
    const convert = vi.fn().mockResolvedValue({ok:true});
    vi.stubGlobal('electronAPI', {disks:{draftFolder:async () => 'stage',convert}});
    const vm = await prepareWizardMachine({...disk, copyIds:[disk.disks[0].id]}, 'mttcg');
    expect(convert).toHaveBeenCalledWith(expect.objectContaining({sourcePath:'E:/OS.img',targetPath:'stage/Disks/System.qcow2'}));
    expect(vm.disks[0]).toMatchObject({storage_mode:'managed', format:'qcow2',path:'Disks/System.qcow2'});
  });
  it('creates a managed disk without displacing the ISO', async () => {
    const prepareManaged = vi.fn().mockResolvedValue({ok:true,relativePath:'Disks/System.img'});
    vi.stubGlobal('electronAPI', {disks:{draftFolder:async () => 'stage',prepareManaged}});
    const vm = await prepareWizardMachine({...base, name:'Install', iso:'E:/Setup.iso', disks:[plannedDisk('System',27,base.bus,true,'raw')], tools:true},'whpx');
    expect(prepareManaged).toHaveBeenCalledWith(expect.objectContaining({size:27,format:'raw'}));
    expect(vm.media.iso).toBe('E:/Setup.iso');
    expect(vm.system.boot_order).toBe('cdrom');
    expect(vm.disks[0].path).toBe('Disks/System.img');
  });
  it('shares the advanced workspace, respects drive order and avoids planned copy targets',async()=>{
    const convert=vi.fn().mockResolvedValue({ok:true});
    const draftFolder=vi.fn().mockResolvedValue('stage');
    const prepareManaged=vi.fn().mockResolvedValue({ok:true,relativePath:'Disks/System.qcow2'});
    vi.stubGlobal('electronAPI',{disks:{draftFolder,convert,prepareManaged}});
    const first=importedDisk('E:/OS.img','ide',false);
    const staged={...plannedDisk('Data',10,'sata',true), pending_create:undefined};
    const vm=await prepareWizardMachine({...disk,disks:[first,staged,plannedDisk('System',42,'virtio',true)],copyIds:[first.id]},'tcg');
    expect(vm.id).toBe(base.machineId);
    expect(draftFolder).toHaveBeenCalledWith(vm.id);
    expect(prepareManaged).toHaveBeenCalledTimes(1);
    expect(vm.disks.map(d=>[d.path,d.boot])).toEqual([['Disks/System-2.qcow2',true],['Disks/Data.qcow2',false],['Disks/System.qcow2',false]]);
  });
  it('retains completed disks for retry after failure',async()=>{
    const prepareManaged=vi.fn().mockResolvedValueOnce({ok:true,relativePath:'Disks/A.qcow2'}).mockResolvedValueOnce({ok:false})
      .mockResolvedValueOnce({ok:true,relativePath:'Disks/B.qcow2'});
    vi.stubGlobal('electronAPI',{disks:{draftFolder:async()=>'stage',prepareManaged}});
    const disks=[plannedDisk('A',10,'ide',true),plannedDisk('B',12,'sata',false)];
    await expect(prepareWizardMachine({...disk,disks},'tcg',d=>{disks[0]=d;})).rejects.toThrow();
    await prepareWizardMachine({...disk,disks},'tcg');
    expect(prepareManaged.mock.calls.map(([r])=>r.name)).toEqual(['A','B','B']);
  });
  it('removes x86-only hardware when switching to ARM64', async () => {
    const arm = selectArchitecture({...disk, graphics:true, tools:true, uefi:false}, 'aarch64');
    expect(arm.tools).toBe(false);
    const vm = await prepareWizardMachine(arm,'mttcg');
    expect(vm.system).toMatchObject({uefi:true, machine_type:'virt',cpu_model:'cortex-a72'});
    expect(vm.display.gpu).toBe('virtio-gpu-pci');
    expect(vm.disks[0].interface).toBe('scsi');
  });
});
