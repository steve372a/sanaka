import { createMachineFromTemplate } from '../domain/templates';
import { sakaMachineSchema, type SakaMachine, type DiskInterface } from '../domain/schemas';
import type { AppMetadata, QemuEnvironment } from '../types/electron';
import { imageName, type ImageDisk } from './imageDraft';

export type Guest = 'win11' | 'linux' | 'custom';
export type Architecture = 'x86_64' | 'i386' | 'aarch64';
export type Accelerator = SakaMachine['system']['accelerator'];
export interface WizardSettings {
  source: 'iso' | 'disk';
  os: Guest;
  arch: Architecture;
  name: string;
  automatic: boolean;
  cpu: number;
  ram: number;
  machineId: string;
  disks: ImageDisk[];
  iso: string;
  copyIds: string[];
  storageReady: boolean;
  uefi: boolean;
  bus: DiskInterface;
  network: boolean;
  sound: boolean;
  graphics: boolean;
  vram?: SakaMachine['display']['vram_mb'];
  renderer: 'default' | 'opengl' | 'auto';
  start: boolean;
  tools: boolean;
}

export function hostLimits(meta: AppMetadata | null) {
  const cpu = meta?.logicalProcessors || navigator.hardwareConcurrency || 1;
  const ram = meta?.memoryMiB ? Math.max(.5, Math.floor(meta.memoryMiB / 512) / 2) : null;
  return { cpu, ram, maxCpu: Math.min(cpu, 64), maxRam: Math.min(ram ?? 256, 256) };
}

export function initialWizard(host: ReturnType<typeof hostLimits>): WizardSettings {
  return {
    source: 'iso', os: 'win11', name: '', arch: 'x86_64', automatic: true,
    cpu: Math.max(1, Math.min(4, Math.floor(host.cpu / 2))),
    ram: Math.max(.5, Math.min(4, Math.floor(host.maxRam) / 2)), machineId: createMachineFromTemplate('win11').id,
    disks: [], iso: '', copyIds: [], storageReady:false,
    uefi: true, bus: 'sata', network: true, sound: true, graphics: false, renderer: 'auto',
    start: true, tools: false
  };
}

export function changeBus(s: WizardSettings, bus: DiskInterface) {
  return {...s, bus, disks:s.disks.map(d => d.interface === s.bus || (s.arch === 'aarch64' && !['scsi','virtio'].includes(d.interface))
    ? {...d, interface:bus} : d)};
}

export function selectArchitecture(s: WizardSettings, arch: Architecture): WizardSettings {
  const arm = arch === 'aarch64';
  return { ...changeBus({...s,arch},arm ? 'scsi' : arch === 'i386' ? 'ide' : 'sata'), ram: arch === 'i386' ? Math.min(4, s.ram) : s.ram,
    uefi: arm || s.uefi,
    graphics: !arm && s.graphics, tools: !arm && s.tools };
}

export function selectAccelerator(s: WizardSettings, verified: QemuEnvironment['verifiedAccelerator']): Accelerator {
  return s.automatic && verified ? verified : s.cpu > 1 ? 'mttcg' : 'tcg';
}

// Construct a fresh machine only on confirmation. Never reuse the selected machine's path or ID.
export async function prepareWizardMachine(s: WizardSettings, accelerator: Accelerator, staged?: (disk:ImageDisk) => void) {
  if (!s.disks.length || (s.source === 'iso' && !s.iso) || !s.name.trim()) throw new Error('Incomplete configuration');
  const machine = createMachineFromTemplate(s.os);
  machine.id = s.machineId;
  const arm = s.arch === 'aarch64';
  const install = s.source === 'iso';
  machine.title = s.name.trim();
  if (s.os === 'win11') machine.template.label = 'Windows';
  machine.system = { ...machine.system, arch: s.arch, accelerator,
    machine_type: arm ? 'virt' : s.disks[0].interface === 'ide' ? 'pc-i440fx-9.2' : 'pc-q35-9.2',
    boot_order: install ? 'cdrom' : 'disk', uefi: arm || s.uefi,
    cpu_cores: s.cpu, memory_mib: s.ram * 1024,
    sound_card: !s.sound ? 'none' : s.arch === 'i386' ? 'ac97' : 'intel-hda' };
  if (arm) machine.system.cpu_model = ['hvf', 'kvm'].includes(accelerator) ? 'host' : 'cortex-a72';
  machine.network.enabled = s.network;
  machine.network.card = arm ? 'virtio-net-pci' : s.os === 'linux' ? 'e1000' : 'rtl8139';
  machine.display.gpu = arm ? 'virtio-gpu-pci' : s.graphics ? 'vmvga' : 'std';
  if (s.graphics && !arm && s.vram) machine.display.vram_mb = s.vram;
  if (s.graphics && !arm) machine.display.renderer = s.renderer;
  machine.media.iso = install ? s.iso : '';
  machine.disks = [];
  const reserved = new Set(s.disks.filter(d => d.storage_mode === 'managed').map(d => d.path.toLowerCase()));
  let folder: string | undefined;
  let checkedLocalFiles = false;
  for (const source of s.disks) {
    const disk = {...source, boot: machine.disks.length === 0};
    const copy = source.storage_mode === 'external' && s.copyIds.includes(source.id);
    if (source.pending_create || copy) {
      const api = window.electronAPI.disks;
      if (!api.draftFolder) throw new Error('Missing disk workspace');
      folder ??= await api.draftFolder(machine.id);
      if (source.pending_create) {
        const result = await api.prepareManaged({bundlePath:folder, diskId:disk.id, name:imageName(source.path),
          ...source.pending_create, format:source.format ?? 'qcow2', options:{preallocate:!!source.image_options?.preallocate}});
        if (!result.ok || !result.relativePath) throw new Error('Disk creation failed');
        disk.path = result.relativePath;
        delete disk.pending_create;
      } else {
        // Flatten backing chains, reserving all planned names before writing the first copy.
        if (!checkedLocalFiles && api.listLocalImages) {
          const {images} = await api.listLocalImages(folder);
          images.forEach(image => reserved.add(image.path.toLowerCase()));
          checkedLocalFiles = true;
        }
        let n = 1;
        disk.path = 'Disks/System.qcow2';
        while (reserved.has(disk.path.toLowerCase())) disk.path = `Disks/System-${++n}.qcow2`;
        reserved.add(disk.path.toLowerCase());
        disk.format = 'qcow2';
        const result = await api.convert({sourcePath:source.path, sourceFormat:source.format,
          targetPath:`${folder}/${disk.path}`, targetFormat:'qcow2'});
        if (!result.ok) throw new Error('Disk copy failed');
      }
      disk.storage_mode = 'managed';
      // Keep completed work if a later disk fails or the user retries saving.
      staged?.(disk);
    }
    machine.disks.push(disk);
  }
  return sakaMachineSchema.parse(machine);
}
