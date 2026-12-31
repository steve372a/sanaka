import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { defaultSettings } from '../domain/defaults';
import { createMachineFromTemplate } from '../domain/templates';
import { parseSakaContent, serializeSakaMachine } from '../lib/saka';

afterEach(() => { vi.unstubAllGlobals(); });

describe('Android desktop builder integration', () => {
  it('selects the built-in BIOS again on each launch without replacing custom firmware', async () => {
    let language = 'zh-CN';
    vi.stubGlobal('SanakaNative', { read: () => JSON.stringify({ language }) });
    const { command } = await import('./runtime');
    const m = createMachineFromTemplate('win7');
    m.system.uefi = false;
    expect(command(m).args).toContain('bios/bios-sanaka-chn.bin');
    expect(command(m).args).toContain('name=opt/sanaka/hold,string=5');
    m.system.bios_speed = 0;
    m.system.bios_hold = 8;
    expect(command(m).args).toContain('name=opt/sanaka/speed,string=0');
    expect(command(m).args).toContain('name=opt/sanaka/hold,string=8');
    language = 'ja-JP';
    expect(command(m).args).toContain('bios/bios-sanaka-eng.bin');
    for (const arch of ['i386','x86_64'] as const) {
      const pc = createMachineFromTemplate('winxp');
      pc.system.arch = arch;
      pc.display.gpu = 'cirrus-vga';
      pc.network.enabled = false;
      pc.system.uefi = false;
      language = 'en-US';
      expect(command(pc).args).toContain('bios/bios-sanaka-eng.bin');
      pc.system.uefi = true;
      language = 'fr-FR';
      expect(command(pc).args).toContain(`bios/sanaka-${arch}-eng.efi`);
      expect(command(pc).args).toContain(`if=pflash,format=raw,readonly=on,file=bios/edk2-${arch}-code.fd`);
      language = 'zh-CN';
      expect(command(pc).args).toContain(`bios/sanaka-${arch}-chn.efi`);
    }
    m.advanced.qemu_args = '-bios custom.bin';
    expect(command(m).args.filter(arg => arg === '-bios')).toHaveLength(1);
    expect(command(m).args).toContain('custom.bin');
    expect(command(m).args).not.toContain('-fw_cfg');
  });

  it('restores the old four-template catalog and materializes both disks before the first save', async () => {
    const user = userEvent.setup();
    const contents = new Map<string, string>([
      ['snapshot', JSON.stringify({ arch: 'arm64-v8a', running: '' })], ['recents', '[]'],
      ['settings', JSON.stringify({ ...defaultSettings, templateCatalog: defaultSettings.templateCatalog.slice(2) })]
    ]);
    const creates: string[] = [];
    vi.stubGlobal('matchMedia', () => ({ matches: false }));
    vi.stubGlobal('SanakaNative', {
      read: (key: string) => contents.get(key) || '',
      write: (key: string, value: string) => { contents.set(key, value); return true; },
      post: (input: string) => {
        const { seq, action, request } = JSON.parse(input);
        if (action === 'create') {
          creates.push(request.name);
          window.sanakaReply?.(seq, JSON.stringify({ ok: true, relativePath: `disk-${creates.length}.qcow2/${request.name}.qcow2` }), '');
        } else window.sanakaReply?.(seq, 'ok', '');
      }
    });
    await import('./bridge');
    const { AppStoreProvider } = await import('../store/AppStore');
    const { MachineBuilderPage } = await import('../pages/MachineBuilderPage');
    render(<AppStoreProvider><MemoryRouter initialEntries={['/machines/new']}><MachineBuilderPage /></MemoryRouter></AppStoreProvider>);
    await screen.findByLabelText('虚拟机名称');
    for (const name of ['Windows 98', 'Windows XP', 'Windows 7', 'Windows 10', 'Linux Generic', 'Custom']) {
      expect(screen.getByRole('button', { name: new RegExp(name) })).toBeInTheDocument();
    }
    for (const name of ['QEMU 架构', '机器类型', '加速方式', '声卡', '显卡', '网卡类型', '音频方式']) {
      expect(screen.getByRole('button', { name })).toBeInTheDocument();
    }
    expect(screen.getByTestId('qemu-args-toggle')).toBeInTheDocument();
    expect(screen.queryByRole('slider', {name:'显存'})).toBeNull();
    expect(screen.getByRole('button', {name:'Vulkan'})).toHaveAttribute('aria-haspopup','dialog');
    expect(screen.queryByRole('button',{name:/使用全部可用核心/})).toBeNull();
    await user.click(screen.getByRole('checkbox', { name: 'UEFI' }));
    expect(screen.getByText('CODE 固件文件')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: '添加磁盘' }));
    await user.click(await screen.findByRole('tab', { name: '创建镜像' }));
    for (const name of ['System', 'Data']) {
      await user.type(screen.getByPlaceholderText('输入镜像名称'), name);
      await user.click(screen.getAllByRole('button', { name: '创建镜像' }).at(-1)!);
    }
    await user.click(screen.getByRole('button', { name: '关闭' }));
    await user.click(screen.getByRole('button', { name: '创建虚拟机' }));
    await waitFor(() => expect(creates).toEqual(['System', 'Data']));
    const saved = [...contents].find(([key]) => key.startsWith('/machines/'));
    const m = parseSakaContent(saved![1]);
    if (m.kind !== 'machine') throw new Error('Expected machine');
    expect(m.system.uefi).toBe(true);
    expect(m.disks.map(d => d.path)).toEqual(['disk-1.qcow2/System.qcow2', 'disk-2.qcow2/Data.qcow2']);
    expect(m.network.enabled).toBe(true);
    contents.set(`bios-pending-${m.id}`, '19');
    await act(async () => { window.sanakaEvent?.('bios', m.id); });
    const updated = parseSakaContent(contents.get(saved![0])!);
    expect(updated.system).toMatchObject({ boot_order: 'disk', bios_hold: 2, bios_speed: 1 });
    expect(contents.get(`bios-pending-${m.id}`)).toBe('');
    expect(updated).toMatchObject({ kind: 'machine', disks: m.disks });
  });

  it('passes the saved OpenGL choice to Android only for VMware SVGA 3D', async () => {
    vi.resetModules();
    const machine = createMachineFromTemplate('win7');
    const path = `/machines/${machine.id}`;
    const received: boolean[][] = [];
    vi.stubGlobal('SanakaNative', {
      read: (key: string) => key === path ? serializeSakaMachine(machine) : JSON.stringify({ vmvga: true, arch: 'arm64-v8a' }),
      post: (message: string) => {
        const request = JSON.parse(message);
        if (request.action === 'start') received.push([request.openGL,request.autoRenderer]);
        window.sanakaReply?.(request.seq, 'ok', '');
      }
    });
    await import('./bridge');
    const start = () => window.electronAPI.runtime.startMachine(path);
    machine.display.gpu = 'vmvga';
    expect(await start()).toMatchObject({ ok: true });
    machine.display.renderer = 'opengl';
    expect(await start()).toMatchObject({ ok: true });
    machine.display.renderer = 'auto';
    expect(await start()).toMatchObject({ ok: true });
    machine.display.gpu = 'std';
    expect(await start()).toMatchObject({ ok: true });
    expect(received).toEqual([[false,false],[true,false],[false,true],[false,false]]);
    vi.resetModules();
  });

  it('adds the 3D device to the same x86_64 runtime only on supported PCs', async () => {
    const m = createMachineFromTemplate('win7');
    m.display.gpu = 'vmvga';
    m.system.cpu_model = 'max';
    m.system.boot_order = 'disk';
    m.disks = [{ id: 'system', path: 'disk-7ae0.qcow2/Win7.qcow2', interface: 'scsi', boot: true,
      storage_mode: 'external', source_path: '', readonly: false, format: 'qcow2' }];
    vi.resetModules();
    vi.stubGlobal('SanakaNative', { read: () => JSON.stringify({ vmvga: false }) });
    const { command: importWithout3D } = await import('./runtime');
    expect(() => importWithout3D(m)).toThrow(/Vulkan/);
    vi.resetModules();
    vi.stubGlobal('SanakaNative', { read: () => JSON.stringify({ vmvga: true }) });
    const { command } = await import('./runtime');
    const result = command(m);
    expect(result.binaryPath).toBe('qemu-system-x86_64');
    const info = result.args.find((s: string) => s.startsWith('name=opt/sanaka/info,'));
    expect(info?.split(':')[2]).toBe('00570069006e0037002e00710063006f00770032');
    expect(command(m, true).args).not.toContain(info);
    const vga = command({ ...m, display: { ...m.display, gpu: 'std' } });
    expect(vga.binaryPath).toBe(result.binaryPath);
    expect(vga.args.join(' ')).not.toContain('vmvga');
    m.display.vram_mb = 256;
    expect(command(m).args).toContain('vmvga,3d=on,vgpu=9,vgamem_mb=256');
    expect(command({ ...m, display: { ...m.display, gpu: 'std' } }).args.join(' ')).not.toContain('vgamem_mb');
    expect(result.args).toEqual(expect.arrayContaining(['pc-q35-9.2,vmport=on', 'max', 'vmvga,3d=on,vgpu=9,vgamem_mb=128',
      'mptsas1068,id=scsi0', 'scsi-hd,drive=drive0,bus=scsi0.0', 'unix:screen.sock',
      'wav,id=audio0,path=audio.pipe,out.frequency=48000,timer-period=5000']));
    m.system.arch = 'i386';
    m.system.cpu_model = '';
    expect(command(m).binaryPath).toBe('qemu-system-x86_64');
    expect(command(m).args).toContain('qemu32');
    m.system.arch = 'aarch64';
    expect(() => command(m)).toThrow(/x86/);
    vi.resetModules();
  });

  it.each(['x86_64','i386','arm','aarch64','ppc','ppc64','riscv64'] as const)('selects the %s executable', async arch => {
    const {command} = await import('./runtime');
    const m = createMachineFromTemplate('linux');
    m.system.arch = arch;
    m.system.uefi = false;
    m.system.machine_type = arch === 'ppc' ? 'mac99' : arch === 'ppc64' ? 'pseries' : ['x86_64','i386'].includes(arch) ? 'pc' : 'virt';
    m.system.accelerator = 'tcg';
    m.peripherals.usb_tablet = true;
    const result = command(m);
    expect(result.binaryPath).toBe(`qemu-system-${arch}`);
    expect(result.args.includes('-bios')).toBe(['x86_64', 'i386'].includes(arch));
    if (arch === 'aarch64') expect(result.args).toContain('cortex-a57');
    if (arch === 'ppc64') expect(result.args).toContain('spapr-vscsi,id=scsi0');
    if (['arm','aarch64','riscv64','ppc64'].includes(arch)) expect(result.args).toContain('usb-kbd,bus=xhci.0');
  });

  it('passes the per-machine cache size through the Android launch path',async()=>{
    const {command}=await import('./runtime');
    const m=createMachineFromTemplate('linux');
    m.system.accelerator='mttcg';
    m.system.jit_cache_mib=768;
    expect(command(m).args).toContain('tcg,thread=multi,tb-size=768');
    m.system.accelerator='tcg';
    expect(command(m).args).toContain('tcg,tb-size=768');
    delete m.system.jit_cache_mib;
    expect(command(m).args.join(' ')).not.toContain('tb-size');
  });

  it('keeps writable firmware separate across guest architectures', async () => {
    const {resolveUefiFirmware} = await import('./QemuHost');
    for (const arch of ['aarch64','arm','riscv64']) {
      const code = arch === 'riscv64' ? 'riscv' : arch;
      expect(resolveUefiFirmware('', 'virt', arch, '', undefined)).toEqual({
        codePath: `bios/edk2-${code}-code.fd`, varsPath: `uefi-${arch}-vars.fd`
      });
    }
    expect(resolveUefiFirmware('', 'pc', 'x86_64', '', undefined).varsPath).toBe('uefi-vars.fd');
  });

  it('passes both disks, legacy template hardware and advanced CPU settings through the shared builder', async () => {
    const { command } = await import('./runtime');
    const m = createMachineFromTemplate('win98');
    m.advanced.qemu_args = '-cpu pentium2\n-no-reboot';
    m.disks = ['disk-a.qcow2/A.qcow2','disk-b.raw/B.img'].map((path,i) => ({ path, id: `d${i}`, interface: 'ide',
      storage_mode: 'managed', source_path: '', readonly: false, boot: !i }));
    const { args } = command(m);
    expect(args).toEqual(expect.arrayContaining(['pc-i440fx-9.2','cirrus','pentium2','-no-reboot','user,id=net0',
      'file=disk-a.qcow2,format=qcow2,id=drive0,if=none', 'file=disk-b.raw,format=raw,id=drive1,if=none', 'sb16,audiodev=audio0']));
    m.system.arch = 'none';
    expect(() => command(m)).toThrow(/架构/);
    expect(m.disks[0].path).toBe('disk-a.qcow2/A.qcow2');
  });
});
