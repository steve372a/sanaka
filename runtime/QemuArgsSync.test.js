import { describe, expect, it } from 'vitest';
import {
  applyControlledEdit,
  buildArgList,
  normalizeCustomArgs,
  removeControlledArg
} from './QemuArgsSync';

const baseMachine = {
  format_version: 1,
  kind: 'machine',
  id: 'test-machine',
  title: 'Test Machine',
  description: '',
  template: { key: 'custom', label: 'Custom' },
  system: {
    arch: 'x86_64',
    machine_type: 'q35',
    accelerator: 'tcg',
    boot_order: 'cdrom',
    uefi: false,
    memory_mib: 2048,
    cpu_cores: 2,
    sound_card: 'intel-hda'
  },
  media: { iso: '', floppy: '' },
  disks: [],
  network: { enabled: true, mode: 'user', card: 'e1000' },
  sharing: { enabled: false, hostPath: '', mode: 'readwrite', shareName: 'qemu' },
  integration: { clipboard: { enabled: false, mode: 'text', autoConnect: true } },
  display: { frontend: 'sanaka', gpu: 'std', sanaka: { backend: 'vnc', scale_mode: 'fit', clipboard: true } },
  peripherals: { usb_tablet: true },
  advanced: { audio_backend: 'auto', qemu_args: '' }
};

describe('QemuArgsSync', () => {
  it('round trips a bounded JIT cache and omits it on hardware accelerators',()=>{
    const raw='-accel tcg,thread=multi,tb-size=1536';
    const m=applyControlledEdit(baseMachine,'system.accelerator',raw);
    expect(m.system).toMatchObject({accelerator:'mttcg',jit_cache_mib:1536});
    expect(buildArgList(m).map(i=>i.raw)).toContain(raw);
    const automatic=applyControlledEdit(m,'system.accelerator','-accel tcg,thread=multi');
    expect(automatic.system).not.toHaveProperty('jit_cache_mib');
    expect(buildArgList(automatic).map(i=>i.raw)).toContain('-accel tcg,thread=multi');
    expect(m.system.jit_cache_mib).toBe(1536);
    expect(applyControlledEdit(m,'system.accelerator','-accel tcg,tb-size=99999')).toBeNull();
    m.system.accelerator='whpx';
    expect(buildArgList(m).map(i=>i.raw)).toContain('-accel whpx');
  });
  it('moves legacy CPU settings into the model field without changing core count', () => {
    const { machine, args } = normalizeCustomArgs(baseMachine, ['-cpu core2duo', '-cpu Haswell,-avx', '-no-reboot']);
    expect(machine.system).toMatchObject({ cpu_model: 'Haswell,-avx', cpu_cores: 2 });
    expect(machine.advanced.qemu_args).toBe('-no-reboot');
    expect(args.map(item => item.raw)).toContain('-cpu Haswell,-avx');
    expect(applyControlledEdit(machine, 'system.cpu_model', '-cpu -smp')).toBeNull();
    expect(removeControlledArg(machine, 'system.cpu_model').system.cpu_model).toBe('');
  });

  it('builds controlled args from backend-owned machine semantics', () => {
    const args = buildArgList(baseMachine);
    expect(args.map((item) => item.raw)).toEqual([
      '-m 2048',
      '-smp 2',
      '-accel tcg',
      '-boot d',
      '-netdev user,id=net0',
      expect.stringMatching(/^-device e1000,netdev=net0,mac=/)
    ]);
  });

  it('applies boot edits using actual qemu boot letters', () => {
    const updated = applyControlledEdit(baseMachine, 'system.boot_order', '-boot c');
    expect(updated?.system.boot_order).toBe('disk');
  });

  it('promotes controlled-looking custom args back into machine fields', () => {
    const result = normalizeCustomArgs(baseMachine, [
      '-m 4096',
      '-machine pc-i440fx-9.2',
      '-accel whpx',
      '-global ICH9-LPC.disable_s3=1'
    ]);
    expect(result.machine.system.memory_mib).toBe(4096);
    expect(result.machine.system.machine_type).toBe('pc-i440fx-9.2');
    expect(result.machine.system.accelerator).toBe('whpx');
    expect(result.machine.advanced.qemu_args).toBe('-global ICH9-LPC.disable_s3=1');
    expect(result.args.map((item) => item.raw)).toContain('-m 4096');
    expect(result.args.map((item) => item.raw)).toContain('-global ICH9-LPC.disable_s3=1');
  });

  it('promotes network mode and card custom args into UI-backed machine fields', () => {
    const networkDisabled = {
      ...baseMachine,
      network: { enabled: false, mode: 'user', card: 'e1000' },
      advanced: { ...baseMachine.advanced, qemu_args: '' }
    };
    const result = normalizeCustomArgs(networkDisabled, ['-netdev bridge,id=net0', '-device rtl8139,netdev=net0']);
    expect(result.machine.network.enabled).toBe(true);
    expect(result.machine.network.mode).toBe('bridge');
    expect(result.machine.network.card).toBe('rtl8139');
    expect(result.machine.advanced.qemu_args).toBe('');
  });
});
