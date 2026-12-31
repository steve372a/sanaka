import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createMachineFromTemplate } from '../src/domain/templates';
import { QemuDetector } from './QemuDetector';
import { QemuCommandBuilder } from './QemuCommandBuilder';
import { classifyRaw, normalizeCustomArgs } from './QemuArgsSync';
import { serializeSakaMachine, parseSakaContent } from '../src/lib/saka';

function request() {
  const machine = createMachineFromTemplate('win7');
  machine.display.gpu = 'vmvga';
  machine.disks.push({ path: 'C:/disk.qcow2', interface: 'scsi' });
  return {
    machine,
    environment: {
      binaries: {
        x86_64: { found: true, path: 'stock.exe' },
        vmvga: { found: true, path: 'vmvga.exe' }
      },
      accelerators: ['whpx', 'tcg', 'mttcg']
    },
    runtimePaths: { qmp: { transport: 'tcp', host: '127.0.0.1', port: 47000 } },
    displayConfig: { port: 5901, websocketPort: 5700, displayNumber: 1 },
    host: { platform: 'win32', arch: 'x64' }
  };
}

describe('Windows 7 Aero', () => {
  const builder = new QemuCommandBuilder();
  it('emits a single CPU model even with old custom flags and 3D defaults', () => {
    const options = request();
    options.machine.advanced = { qemu_args: '-cpu qemu64 -no-reboot -cpu core2duo' };
    for (const [model, expected] of [[undefined, 'core2duo'], ['Haswell,-avx', 'Haswell,-avx'], ['', 'max']]) {
      options.machine.system.cpu_model = model;
      const { args } = builder.build(options);
      expect(args.filter(value => value === '-cpu')).toHaveLength(1);
      expect(args[args.indexOf('-cpu') + 1]).toBe(expected);
      expect(args).toContain('-no-reboot');
    }
    options.machine.advanced.qemu_args = '-cpu -no-reboot';
    expect(() => builder.build(options)).toThrow(/Missing CPU/);
  });
  it('detects only a compatible renderer and keeps it out of the architecture list', async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'sanaka-vmvga-'));
    try {
      for (const dir of ['bin', 'vmvga']) {
        fs.mkdirSync(path.join(root, dir));
        fs.writeFileSync(path.join(root, dir, 'qemu-system-x86_64.exe'), '');
      }
      let help = 'vgamem_mb=<uint32>';
      const detector = new QemuDetector({
        platform: 'win32', externalDir: root, env: { PATHEXT: '.exe' },
        execFileImpl: async (_, args) => ({ stdout: args[0] === '--version' ? 'QEMU 11.1.1' : args[0] === '-accel' ? 'tcg\nwhpx\n' : '', stderr: help })
      });
      expect((await detector.detect()).binaries.vmvga).toBeUndefined();
      help += '\n3d=<bool>\nvgpu=<str>';
      const result = await detector.detect();
      expect(result.binaries.vmvga?.found).toBe(true);
      expect(result.binaries.vmvga.whpx).toBe(true);
      expect(result.availableSystemTargets).toEqual(['x86_64']);
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });

  it('uses MTTCG with the 3D renderer, offline SAS disk and noVNC', () => {
    const { binaryPath, args } = builder.build(request());
    expect(binaryPath).toBe('vmvga.exe');
    expect(args.join(' ')).toContain('-vga none -device vmvga,3d=on,vgpu=9,vgamem_mb=128');
    expect(args.join(' ')).toContain('-nic none');
    expect(args).toEqual(expect.arrayContaining(['pc-q35-9.2,vmport=on', 'tcg,thread=multi', 'max',
      'mptsas1068,id=scsi0', '127.0.0.1:1,websocket=5700']));
    expect(classifyRaw('-device vmvga,3d=off').source).toBe('custom');
  });

  it.each([16, 32, 64, 128, 256, 512])('round trips the %i MB 3D device without duplicating custom arguments', size => {
    const options = request();
    const device = `vmvga,3d=on,vgpu=9,vgamem_mb=${size}`;
    const { machine } = normalizeCustomArgs(createMachineFromTemplate('win7'), [`-device ${device}`]);
    const display = parseSakaContent(serializeSakaMachine(machine)).display;
    expect(display).toMatchObject({ gpu: 'vmvga', vram_mb: size });
    expect(machine.advanced.qemu_args).toBe('');
    options.machine.display = display;
    expect(builder.build(options).args.filter(s => s.startsWith('vmvga,'))).toEqual([device]);
    expect(classifyRaw(`-device ${device},unknown=on`).source).toBe('custom');
  });

  it('applies the saved memory only to SVGA 3D', () => {
    const options = request();
    const display = options.machine.display;
    display.vram_mb = 256;
    display.gpu = 'std';
    expect(builder.build(options).args.join(' ')).not.toContain('vgamem_mb');
    display.gpu = 'virtio-vga';
    expect(builder.build(options).args.join(' ')).not.toContain('vgamem_mb');
    display.gpu = 'vmvga';
    expect(builder.build(options).args.join(' ')).toContain('vmvga,3d=on,vgpu=9,vgamem_mb=256');
  });

  it('leaves ordinary VMware SVGA on the stock binary', () => {
    const options = request();
    options.machine.display.gpu = 'vmware-svga';
    options.machine.template.key = 'win11';
    const { binaryPath, args } = builder.build(options);
    expect(binaryPath).toBe('stock.exe');
    expect(args).not.toContain('-cpu');
    expect(args).toContain('virtio-scsi-pci,id=scsi0');
    expect(args.join(' ')).toContain('-vga vmware');
    expect(args.join(' ')).not.toContain('vmport');
  });

  it('allows WHPX only for a capable Windows x86 renderer and preserves explicit CPU models', () => {
    const options = request();
    options.environment.binaries.vmvga.whpx = true;
    options.machine.system.accelerator = 'whpx';
    expect(builder.build(options).args.join(' ')).toContain('-accel whpx -cpu qemu64,-svm');
    options.machine.system.cpu_model = 'Westmere';
    expect(builder.build(options).args).toContain('Westmere');
    options.host.platform = 'android';
    expect(() => builder.build(options)).toThrow(/TCG/);
  });

  it('rejects missing or incompatible 3D configurations before launch', () => {
    const options = request();
    options.host.platform = 'darwin';
    expect(() => builder.build(options)).toThrow(/Windows host/);
    options.host.platform = 'win32';
    options.machine.system.accelerator = 'whpx';
    expect(() => builder.build(options)).toThrow(/TCG/);
    options.machine.system.accelerator = 'tcg';
    delete options.environment.binaries.vmvga;
    expect(() => builder.build(options)).toThrow(/unavailable/);
  });
});
