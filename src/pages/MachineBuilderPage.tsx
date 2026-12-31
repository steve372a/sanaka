import { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import type { DiskInterface, SakaMachine } from '../domain/schemas';
import { SectionCard, StatusChip } from '../components/Field';
import { GpuCompatibility } from '../android/GpuCompatibility';
import { SwitchGpuDialog, VideoMemory } from '../components/VideoMemory';
import { EnhancementsGuide } from '../components/EnhancementsGuide';
import { VncSettings } from '../components/VncSettings';
import { MaterialSelect } from '../components/MaterialSelect';
import { HardwareIcon } from '../components/HardwareIcon';
import { SettingsDisclosure } from '../components/SettingsDisclosure';
import '../styles/builder-hardware.css';
import { DiskImageManager } from '../components/DiskImageManager';
import { Checkbox } from '../components/Checkbox';
import { QemuArgsList } from '../components/QemuArgsList';
import { WebFilePickerDialog } from '../components/WebFileBrowser';
import { TemplateIcon } from '../components/TemplateIcon';
import { Toast } from '../components/Toast';
import { useT } from '../hooks/useT';
import { collectMachineWarnings, getSupportedAccelerators, isGuestArchCompatibleWithHost, makeAudioHint, makeDisplayHint } from '../lib/machine';
import { machineRoute } from '../lib/routes';
import { getWebResourceDisplayName, isExternalWebResource, isWebMode, showWebModificationNotice } from '../lib/webMode';
import { useAppStore, getUniqueMachineTitle } from '../store/AppStore';

// SVG Icons
const WindowsIcon = () => (
  <svg viewBox="0 0 24 24" fill="currentColor" width="100%" height="100%">
    <path d="M0 3.449L9.75 2.1v9.45H0V3.449zM0 12.45h9.75v9.45L0 20.551v-8.101zM10.8 1.95L24 0v11.55H10.8V1.95zM10.8 12.45H24v11.55l-13.2-1.95v-9.6z" />
  </svg>
);

const BackIcon = () => (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M15 18l-6-6 6-6" />
  </svg>
);

const CheckIcon = () => (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="m5 12 4.2 4.2L19 6.5" />
  </svg>
);

const CustomIcon = () => (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" width="100%" height="100%">
    <circle cx="12" cy="12" r="3" />
    <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z" />
  </svg>
);

const DiskIcon = () => (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" width="100%" height="100%">
    <rect x="2" y="2" width="20" height="8" rx="2" ry="2" />
    <rect x="2" y="14" width="20" height="8" rx="2" ry="2" />
    <line x1="6" y1="6" x2="6.01" y2="6" />
    <line x1="6" y1="18" x2="6.01" y2="18" />
  </svg>
);

const CDIcon = () => (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" width="100%" height="100%">
    <circle cx="12" cy="12" r="10" />
    <circle cx="12" cy="12" r="3" />
  </svg>
);

const TrashIcon = () => (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" width="100%" height="100%">
    <polyline points="3 6 5 6 21 6" />
    <path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2" />
    <line x1="10" y1="11" x2="10" y2="17" />
    <line x1="14" y1="11" x2="14" y2="17" />
  </svg>
);

const CPUIcon = () => (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" width="100%" height="100%">
    <rect x="4" y="4" width="16" height="16" rx="2" />
    <rect x="9" y="9" width="6" height="6" />
    <line x1="9" y1="1" x2="9" y2="4" />
    <line x1="15" y1="1" x2="15" y2="4" />
    <line x1="9" y1="20" x2="9" y2="23" />
    <line x1="15" y1="20" x2="15" y2="23" />
    <line x1="20" y1="9" x2="23" y2="9" />
    <line x1="20" y1="15" x2="23" y2="15" />
    <line x1="1" y1="9" x2="4" y2="9" />
    <line x1="1" y1="15" x2="4" y2="15" />
  </svg>
);

const MonitorIcon = () => (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" width="100%" height="100%">
    <rect x="2" y="3" width="20" height="14" rx="2" />
    <line x1="8" y1="21" x2="16" y2="21" />
    <line x1="12" y1="17" x2="12" y2="21" />
  </svg>
);

const SpeakerIcon = () => (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" width="100%" height="100%">
    <polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5" />
    <path d="M19.07 4.93a10 10 0 0 1 0 14.14M15.54 8.46a5 5 0 0 1 0 7.07" />
  </svg>
);

const NetworkIcon = () => (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" width="100%" height="100%">
    <rect x="16" y="16" width="6" height="6" rx="1" />
    <rect x="2" y="16" width="6" height="6" rx="1" />
    <rect x="9" y="2" width="6" height="6" rx="1" />
    <path d="M12 8v8M5 16v-3a1 1 0 0 1 1-1h12a1 1 0 0 1 1 1v3" />
  </svg>
);

const AlertIcon = () => (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" width="100%" height="100%">
    <path d="M10.29 3.86L1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z" />
    <line x1="12" y1="9" x2="12" y2="13" />
    <line x1="12" y1="17" x2="12.01" y2="17" />
  </svg>
);

const FirmwareIcon = () => (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" width="100%" height="100%">
    <rect x="6" y="2" width="12" height="20" rx="2" />
    <path d="M9 6h6" />
    <path d="M9 10h6" />
    <path d="M9 14h4" />
  </svg>
);

const FileIcon = () => (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" width="100%" height="100%">
    <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" />
    <polyline points="14 2 14 8 20 8" />
  </svg>
);

function getTemplateIcon(key: string) {
  return <TemplateIcon templateKey={key} fallback={<CustomIcon />} />;
}

const archOptions = ['x86_64', 'i386', 'aarch64', 'arm', 'riscv64', 'ppc', 'ppc64'].map((value) => ({ value, label: value })) as Array<{
  value: SakaMachine['system']['arch'];
  label: string;
}>;
const customArchOptions = [
  { value: 'none', label: 'none' },
  ...archOptions
] as Array<{
  value: SakaMachine['system']['arch'];
  label: string;
}>;
const cpuPresets: Partial<Record<SakaMachine['system']['arch'], string[]>> = {
  x86_64: ['max', 'qemu64', 'core2duo', 'Penryn', 'Nehalem', 'SandyBridge', 'IvyBridge', 'Haswell', 'Broadwell', 'Skylake-Client', 'EPYC'],
  i386: ['max', 'qemu32', '486', 'pentium', 'pentium2', 'pentium3', 'coreduo', 'core2duo'],
  aarch64: ['max', 'cortex-a53', 'cortex-a57', 'cortex-a72'],
  arm: ['cortex-a7', 'cortex-a15']
};
const x86MachineTypeOptions = [
  { value: 'pc-q35-11.0', label: 'pc-q35-11.0' },
  { value: 'pc-q35-10.2', label: 'pc-q35-10.2' },
  { value: 'pc-q35-10.1', label: 'pc-q35-10.1' },
  { value: 'pc-q35-10.0', label: 'pc-q35-10.0' },
  { value: 'pc-q35-9.2', label: 'pc-q35-9.2' },
  { value: 'pc-q35-9.1', label: 'pc-q35-9.1' },
  { value: 'pc-q35-9.0', label: 'pc-q35-9.0' },
  { value: 'q35', label: 'q35' },
  { value: 'pc-i440fx-11.0', label: 'pc-i440fx-11.0' },
  { value: 'pc-i440fx-10.2', label: 'pc-i440fx-10.2' },
  { value: 'pc-i440fx-10.1', label: 'pc-i440fx-10.1' },
  { value: 'pc-i440fx-10.0', label: 'pc-i440fx-10.0' },
  { value: 'pc-i440fx-9.2', label: 'pc-i440fx-9.2' },
  { value: 'pc-i440fx-9.1', label: 'pc-i440fx-9.1' },
  { value: 'pc-i440fx-9.0', label: 'pc-i440fx-9.0' },
  { value: 'pc', label: 'pc' }
] as const;
const aarch64MachineTypeOptions = [
  { value: 'virt', label: 'virt' },
  { value: 'virt-11.0', label: 'virt-11.0' },
  { value: 'virt-10.2', label: 'virt-10.2' },
  { value: 'virt-10.1', label: 'virt-10.1' },
  { value: 'virt-10.0', label: 'virt-10.0' },
  { value: 'virt-9.2', label: 'virt-9.2' },
  { value: 'virt-9.1', label: 'virt-9.1' },
  { value: 'virt-9.0', label: 'virt-9.0' },
  { value: 'virt-8.2', label: 'virt-8.2' },
  { value: 'virt-8.1', label: 'virt-8.1' },
  { value: 'sbsa-ref', label: 'sbsa-ref' },
  { value: 'raspi4b', label: 'raspi4b' },
  { value: 'raspi3b', label: 'raspi3b' },
  { value: 'imx8mp-evk', label: 'imx8mp-evk' },
  { value: 'xlnx-zcu102', label: 'xlnx-zcu102' },
  { value: 'vexpress-a15', label: 'vexpress-a15' },
  { value: 'vexpress-a9', label: 'vexpress-a9' }
] as const;
const armMachineTypeOptions = [
  { value: 'virt', label: 'virt' },
  { value: 'virt-11.0', label: 'virt-11.0' },
  { value: 'virt-10.2', label: 'virt-10.2' },
  { value: 'virt-10.1', label: 'virt-10.1' },
  { value: 'virt-10.0', label: 'virt-10.0' },
  { value: 'virt-9.2', label: 'virt-9.2' },
  { value: 'virt-9.1', label: 'virt-9.1' },
  { value: 'virt-9.0', label: 'virt-9.0' },
  { value: 'virt-8.2', label: 'virt-8.2' },
  { value: 'virt-8.1', label: 'virt-8.1' },
  { value: 'vexpress-a15', label: 'vexpress-a15' },
  { value: 'vexpress-a9', label: 'vexpress-a9' },
  { value: 'realview-eb', label: 'realview-eb' },
  { value: 'realview-eb-mpcore', label: 'realview-eb-mpcore' },
  { value: 'realview-pb-a8', label: 'realview-pb-a8' },
  { value: 'realview-pbx-a9', label: 'realview-pbx-a9' },
  { value: 'versatileab', label: 'versatileab' },
  { value: 'versatilepb', label: 'versatilepb' },
  { value: 'integratorcp', label: 'integratorcp' },
  { value: 'raspi2b', label: 'raspi2b' },
  { value: 'raspi1ap', label: 'raspi1ap' },
  { value: 'raspi0', label: 'raspi0' },
  { value: 'cubieboard', label: 'cubieboard' },
  { value: 'orangepi-pc', label: 'orangepi-pc' },
  { value: 'sabrelite', label: 'sabrelite' },
  { value: 'mcimx7d-sabre', label: 'mcimx7d-sabre' },
  { value: 'mcimx6ul-evk', label: 'mcimx6ul-evk' },
  { value: 'imx25-pdk', label: 'imx25-pdk' },
  { value: 'mps2-an385', label: 'mps2-an385 (Cortex-M3)' },
  { value: 'mps2-an386', label: 'mps2-an386 (Cortex-M4)' },
  { value: 'mps2-an500', label: 'mps2-an500 (Cortex-M7)' },
  { value: 'mps2-an505', label: 'mps2-an505 (Cortex-M33)' },
  { value: 'mps2-an511', label: 'mps2-an511 (Cortex-M3)' },
  { value: 'mps2-an521', label: 'mps2-an521 (dual Cortex-M33)' },
  { value: 'mps3-an524', label: 'mps3-an524 (dual Cortex-M33)' },
  { value: 'mps3-an536', label: 'mps3-an536 (Cortex-R52)' },
  { value: 'mps3-an547', label: 'mps3-an547 (Cortex-M55)' }
] as const;
const riscvMachineTypeOptions = [
  { value: 'virt', label: 'virt' },
  { value: 'spike', label: 'spike' },
  { value: 'sifive_u', label: 'sifive_u' },
  { value: 'sifive_e', label: 'sifive_e' },
  { value: 'microchip-icicle-kit', label: 'microchip-icicle-kit' }
] as const;
const ppcMachineTypeOptions = [
  { value: 'mac99', label: 'mac99' },
  { value: 'g3beige', label: 'g3beige' },
  { value: 'pegasos2', label: 'pegasos2' },
  { value: 'pegasos1', label: 'pegasos1' },
  { value: 'sam460ex', label: 'sam460ex' },
  { value: '40p', label: '40p' }
] as const;
const ppc64MachineTypeOptions = [
  { value: 'pseries', label: 'pseries' },
  { value: 'pseries-11.0', label: 'pseries-11.0' },
  { value: 'pseries-10.2', label: 'pseries-10.2' },
  { value: 'pseries-10.1', label: 'pseries-10.1' },
  { value: 'pseries-10.0', label: 'pseries-10.0' },
  { value: 'pseries-9.2', label: 'pseries-9.2' },
  { value: 'pseries-9.1', label: 'pseries-9.1' },
  { value: 'pseries-9.0', label: 'pseries-9.0' },
  { value: 'powernv10', label: 'powernv10' },
  { value: 'powernv10-rainier', label: 'powernv10-rainier' },
  { value: 'powernv9', label: 'powernv9' },
  { value: 'powernv8', label: 'powernv8' },
  { value: 'mac99', label: 'mac99' },
  { value: 'g3beige', label: 'g3beige' }
] as const;
const fallbackMachineTypeOptions = [
  { value: 'none', label: 'none' }
] as const;
const soundOptions = ['ac97', 'intel-hda', 'sb16', 'virtio-sound-pci'].map((value) => ({ value, label: value })) as Array<{ value: string; label: string }>;
const customSoundOptions = [
  { value: 'none', label: 'none' },
  ...soundOptions
] as Array<{ value: string; label: string }>;
const x86GpuOptions = [
  { value: 'std', label: 'std (Standard VGA)' },
  { value: 'cirrus-vga', label: 'cirrus-vga' },
  { value: 'qxl', label: 'qxl' },
  { value: 'virtio-vga', label: 'virtio-vga' },
  { value: 'vmware-svga', label: 'vmware-svga' }
] as Array<{ value: string; label: string }>;
const armLikeGpuOptions = [
  { value: 'virtio-gpu-pci', label: 'virtio-gpu-pci (推荐)' },
  { value: 'std', label: 'std (实验性)' }
] as Array<{ value: string; label: string }>;
const ppcGpuOptions = [
  { value: 'std', label: 'std (Standard VGA)' },
  { value: 'cirrus-vga', label: 'cirrus-vga' }
] as Array<{ value: string; label: string }>;
const customGpuOptions = [
  { value: 'none', label: 'none' },
  ...x86GpuOptions,
  { value: 'virtio-gpu-pci', label: 'virtio-gpu-pci' }
] as Array<{ value: string; label: string }>;
const networkCardOptions = [
  { value: 'rtl8139', label: 'rtl8139' },
  { value: 'e1000', label: 'e1000' },
  { value: 'pcnet', label: 'pcnet' },
  { value: 'ne2k_pci', label: 'ne2k_pci' },
  { value: 'virtio-net-pci', label: 'virtio-net-pci' }
] as Array<{ value: string; label: string }>;
const customNetworkCardOptions = [
  { value: 'none', label: 'none' },
  ...networkCardOptions
] as Array<{ value: string; label: string }>;
const diskInterfaceOptions = [
  { value: 'ide', label: 'IDE (兼容性)' },
  { value: 'scsi', label: 'SCSI (冷门)' },
  { value: 'sata', label: 'SATA (稍快)' },
  { value: 'virtio', label: 'VirtIO (快，需驱动)' }
] as Array<{ value: DiskInterface; label: string }>;

const networkModeOptions = [
  { value: 'user', label: 'User' },
  { value: 'bridge', label: 'Bridge' }
] as ReadonlyArray<{ value: SakaMachine['network']['mode']; label: string }>;
const audioBackendOptions = [
  { value: 'auto', label: '系统自动' },
  { value: 'pipewire', label: 'PipeWire' },
  { value: 'pulseaudio', label: 'PulseAudio' },
  { value: 'coreaudio', label: 'CoreAudio' },
  { value: 'directsound', label: 'DirectSound' }
] as ReadonlyArray<{ value: SakaMachine['advanced']['audio_backend']; label: string }>;

function withCustomOption<T extends string>(
  options: ReadonlyArray<{ value: T; label: string }>,
  value: T | null | undefined,
  customLabel: string
): Array<{ value: T; label: string }> {
  if (!value) {
    return [...options];
  }
  if (options.some((option) => option.value === value)) {
    return [...options];
  }
  return [{ value, label: customLabel }, ...options];
}

function linuxArchDefaults(arch: SakaMachine['system']['arch']) {
  if (arch === 'i386') {
    return {
      machineType: 'pc-i440fx-9.2',
      accelerator: 'tcg' as SakaMachine['system']['accelerator'],
      soundCard: 'ac97',
      gpu: 'std',
      networkEnabled: true,
      networkCard: 'rtl8139',
      diskInterface: 'ide' as DiskInterface
    };
  }
  if (arch === 'aarch64') {
    return {
      machineType: 'virt',
      accelerator: 'tcg' as SakaMachine['system']['accelerator'],
      soundCard: 'intel-hda',
      gpu: 'virtio-gpu-pci',
      networkEnabled: true,
      networkCard: 'virtio-net-pci',
      diskInterface: 'scsi' as DiskInterface
    };
  }
  if (arch === 'arm') {
    return {
      machineType: 'virt',
      accelerator: 'tcg' as SakaMachine['system']['accelerator'],
      soundCard: 'intel-hda',
      gpu: 'virtio-gpu-pci',
      networkEnabled: true,
      networkCard: 'virtio-net-pci',
      diskInterface: 'scsi' as DiskInterface
    };
  }
  if (arch === 'riscv64') {
    return {
      machineType: 'virt',
      accelerator: 'tcg' as SakaMachine['system']['accelerator'],
      soundCard: 'intel-hda',
      gpu: 'virtio-gpu-pci',
      networkEnabled: true,
      networkCard: 'virtio-net-pci',
      diskInterface: 'scsi' as DiskInterface
    };
  }
  if (arch === 'ppc') {
    return {
      machineType: 'mac99',
      accelerator: 'tcg' as SakaMachine['system']['accelerator'],
      soundCard: 'none',
      gpu: 'std',
      networkEnabled: true,
      networkCard: 'rtl8139',
      diskInterface: 'ide' as DiskInterface
    };
  }
  if (arch === 'ppc64') {
    return {
      machineType: 'pseries',
      accelerator: 'tcg' as SakaMachine['system']['accelerator'],
      soundCard: 'intel-hda',
      gpu: 'virtio-gpu-pci',
      networkEnabled: true,
      networkCard: 'virtio-net-pci',
      diskInterface: 'scsi' as DiskInterface
    };
  }
  return {
    machineType: 'pc-q35-9.2',
    accelerator: 'tcg' as SakaMachine['system']['accelerator'],
    soundCard: 'intel-hda',
    gpu: 'std',
    networkEnabled: true,
    networkCard: 'e1000',
    diskInterface: 'sata' as DiskInterface
  };
}

function gpuOptionsForMachine(machine: SakaMachine) {
  if (machine.template.key === 'custom') {
    return customGpuOptions;
  }
  if (machine.system.arch === 'aarch64' || machine.system.arch === 'arm' || machine.system.arch === 'riscv64' || machine.system.arch === 'ppc64') {
    return armLikeGpuOptions;
  }
  if (machine.system.arch === 'ppc') {
    return ppcGpuOptions;
  }
  return x86GpuOptions;
}

function networkCardOptionsForMachine(machine: SakaMachine) {
  if (machine.template.key === 'custom') {
    return customNetworkCardOptions;
  }
  if (machine.system.arch === 'aarch64' || machine.system.arch === 'arm' || machine.system.arch === 'riscv64' || machine.system.arch === 'ppc64') {
    return [{ value: 'virtio-net-pci', label: 'virtio-net-pci' }] as Array<{ value: string; label: string }>;
  }
  if (machine.system.arch === 'ppc') {
    return [
      { value: 'rtl8139', label: 'rtl8139' },
      { value: 'pcnet', label: 'pcnet' }
    ] as Array<{ value: string; label: string }>;
  }
  return networkCardOptions;
}

function diskInterfaceOptionsForMachine(machine: SakaMachine) {
  if (machine.template.key === 'win7' && machine.system.arch === 'x86_64') {
    return diskInterfaceOptions.map((item) => item.value === 'scsi' ? { ...item, label: 'SCSI (LSI SAS 1068)' } : item);
  }
  if (machine.system.arch === 'aarch64' || machine.system.arch === 'arm' || machine.system.arch === 'riscv64' || machine.system.arch === 'ppc64') {
    return [
      { value: 'scsi', label: 'SCSI (兼容性)' },
      { value: 'virtio', label: 'VirtIO (快，需驱动)' }
    ] as Array<{ value: DiskInterface; label: string }>;
  }
  if (machine.system.arch === 'ppc') {
    return [
      { value: 'ide', label: 'IDE (兼容性)' },
      { value: 'scsi', label: 'SCSI (冷门)' }
    ] as Array<{ value: DiskInterface; label: string }>;
  }
  return diskInterfaceOptions;
}

function supportsUefiForMachine(machine: SakaMachine, android = false) {
  if (android && ['aarch64','arm','riscv64'].includes(machine.system.arch)) {
    return /^virt(?:-[0-9.]+)?$/.test(machine.system.machine_type);
  }
  return (['i386','x86_64'].includes(machine.system.arch) && /^(pc(-.*)?|q35)$/.test(machine.system.machine_type)) ||
    (machine.system.arch === 'aarch64' && machine.system.machine_type === 'virt');
}

export function defaultDiskInterfaceForMachine(machine: SakaMachine): DiskInterface {
  if (machine.template.key === 'custom' || machine.template.key === 'win7') {
    return 'sata';
  }
  if (machine.template.key === 'linux') {
    return linuxArchDefaults(machine.system.arch).diskInterface;
  }
  if (machine.template.key === 'win98' || machine.template.key === 'winxp') {
    return 'ide';
  }
  if (machine.template.key === 'win11') {
    return 'ide';
  }
  return 'virtio';
}

export function MachineBuilderPage() {
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const { draft, templates, createDraftFromTemplateKey, applyTemplateSelection, updateDraft, saveDraft, settings, appMeta, recents, runtimeEnvironment } = useAppStore();
  const t = useT();
  const [isDiskManagerOpen, setIsDiskManagerOpen] = useState(false);
  const [webFilePicker, setWebFilePicker] = useState<'iso' | 'firmware-code' | 'firmware-vars' | null>(null);
  const [architectureNoticeVisible, setArchitectureNoticeVisible] = useState(false);
  const [customCpuFor, setCustomCpuFor] = useState<string | null>(null);
  const [showFloatingSave, setShowFloatingSave] = useState(false);
  const pageRef = useRef<HTMLDivElement>(null);
  const requestedKey = params.get('template') || 'win11';
  const requestedTemplate = templates.some(t => t.key === requestedKey && !t.enabled)
    ? templates.find(t => t.enabled)?.key || requestedKey : requestedKey;
  const freshToken = params.get('fresh');
  const shouldCreateFresh = freshToken !== null;
  const androidHost = Boolean(window.SanakaNative);
  const [builderDialog, setBuilderDialog] = useState<'gpu' | 'enhancements' | null>(null);
  const [requestedRenderer, requestRenderer] = useState<SakaMachine['display']['renderer']>();
  const hostArch = runtimeEnvironment?.arch || appMeta?.arch || null;

  const showArchWarning = useMemo(() => {
    return !isGuestArchCompatibleWithHost(hostArch, draft?.machine.system.arch);
  }, [draft?.machine.system.arch, hostArch]);

  const otherTitles = useMemo(() => {
    if (!draft?.machine) return [];
    return recents
      .filter((r) => r.id !== draft.machine.id)
      .map((r) => r.title.trim().toLowerCase());
  }, [recents, draft?.machine?.id]);

  const isTitleDuplicate = useMemo(() => {
    if (!draft?.machine?.title) return false;
    return otherTitles.includes(draft.machine.title.trim().toLowerCase());
  }, [otherTitles, draft?.machine?.title]);

  const uniqueTitle = useMemo(() => {
    if (!draft?.machine?.title) return '';
    const otherRawTitles = recents
      .filter((r) => r.id !== draft.machine.id)
      .map((r) => r.title);
    return getUniqueMachineTitle(draft.machine.title, otherRawTitles);
  }, [recents, draft?.machine?.title, draft?.machine?.id]);

  const isTitleEmpty = !draft?.machine?.title?.trim();

  const cpuModel = draft?.machine.system.cpu_model ?? '';
  const invalidCpu = /^[-,]|^help$|^[^,]*\s/i.test(cpuModel.trim());
  const system = draft?.machine.system;
  // Keep intermediate input (including an empty field) out of the launch configuration.
  const [coreText, setCoreText] = useState<string>();
  const [ramText, setRamText] = useState<string>();
  useEffect(() => { setCoreText(undefined); setRamText(undefined); }, [draft?.machine.id,system?.arch]);
  const cores = coreText ?? String(system?.cpu_cores ?? '');
  const ram = ramText ?? String(system?.memory_mib ?? '');
  const validNumber = (raw:string, min:number, max:number) => /^\d+$/.test(raw) && Number(raw)>=min && Number(raw)<=max;
  const invalidRam = !validNumber(ram,64,262144);
  const invalidCores = !validNumber(cores,1,64);
  function editNumber(field:'cpu_cores'|'memory_mib', raw:string) {
    const cpu=field==='cpu_cores';
    (cpu ? setCoreText : setRamText)(raw);
    if (validNumber(raw,cpu?1:64,cpu?64:262144)) {
      updateDraft(current => ({...current,system:{...current.system,[field]:Number(raw)}}));
    }
  }
  const [vncPending, setVncPending] = useState(false);
  const [customFirmwareFor, setCustomFirmwareFor] = useState<string | null>(null);
  const firmware = draft?.machine.advanced.firmware;
  const customFirmware = customFirmwareFor === draft?.machine.id || !!firmware?.code_path || !!firmware?.vars_path;
  const missingCode = system?.uefi && customFirmware && !firmware?.code_path;
  const isSaveDisabled = isTitleEmpty || invalidCpu || invalidRam || invalidCores || vncPending || missingCode;

  const openWebFilePicker = (target: 'iso' | 'firmware-code' | 'firmware-vars', currentValue: string) => {
    if (isExternalWebResource(currentValue)) {
      showWebModificationNotice();
      return;
    }
    if (!draft?.filePath) {
      window.dispatchEvent(new CustomEvent('sanaka:web-restriction', {
        detail: { message: settings.language === 'zh-CN' ? '请先创建虚拟机，再管理包内文件。' : 'Create the machine before managing its files.' }
      }));
      return;
    }
    setWebFilePicker(target);
  };

  const bootOrderOptions = useMemo(() => [
    { value: 'none', label: t('builder.bootOptions.none') },
    { value: 'cdrom', label: t('builder.bootOptions.cdrom') },
    { value: 'disk', label: t('builder.bootOptions.disk') },
    { value: 'floppy', label: t('builder.bootOptions.floppy') }
  ] as const, [t]);
  const initializationKeyRef = useRef<string | null>(null);

  useEffect(() => {
    const requestKey = `${requestedTemplate}:${freshToken ?? 'default'}`;
    if ((!draft || shouldCreateFresh) && initializationKeyRef.current !== requestKey) {
      initializationKeyRef.current = requestKey;
      void createDraftFromTemplateKey(requestedTemplate);
      if (shouldCreateFresh || params.get('template')) {
        navigate('/machines/new', { replace: true });
      }
    }
  }, [createDraftFromTemplateKey, draft, freshToken, navigate, params, requestedTemplate, shouldCreateFresh]);

  useEffect(() => {
    const scrollContainer = pageRef.current?.closest('.app-shell__content');
    if (!(scrollContainer instanceof HTMLElement)) {
      return;
    }

    const updateFloatingSave = () => setShowFloatingSave(scrollContainer.scrollTop > 0);
    updateFloatingSave();
    scrollContainer.addEventListener('scroll', updateFloatingSave, { passive: true });
    return () => scrollContainer.removeEventListener('scroll', updateFloatingSave);
  }, [draft?.machine.id]);

  const warnings = useMemo(() => (draft ? collectMachineWarnings(draft.machine) : []), [draft]);
  const machine = draft?.machine ?? null;
  const isCustomTemplate = machine?.template.key === 'custom';
  const machineTypeOptions = useMemo(() => {
    if (isCustomTemplate && machine?.system.arch === 'none') {
      return fallbackMachineTypeOptions;
    }
    const arch = machine?.system.arch;
    if (arch === 'x86_64' || arch === 'i386') {
      return x86MachineTypeOptions;
    }
    if (arch === 'aarch64') {
      return aarch64MachineTypeOptions;
    }
    if (arch === 'arm') {
      return armMachineTypeOptions;
    }
    if (arch === 'riscv64') {
      return riscvMachineTypeOptions;
    }
    if (arch === 'ppc') {
      return ppcMachineTypeOptions;
    }
    if (arch === 'ppc64') {
      return ppc64MachineTypeOptions;
    }
    return fallbackMachineTypeOptions;
  }, [isCustomTemplate, machine?.system.arch]);
  const usesVmvga = machine?.display.gpu === 'vmvga';
  const renderer = machine?.display.renderer ?? 'default';
  const usesGL = usesVmvga && renderer === 'opengl';
  const whpx3d = runtimeEnvironment?.platform === 'win32' && runtimeEnvironment.binaries.vmvga?.whpx;
  const canUseVmvga = ['x86_64','i386'].includes(machine?.system.arch ?? '') && runtimeEnvironment?.binaries?.vmvga?.found;
  const acceleratorOptions = getSupportedAccelerators({
    hostArch,
    guestArch: machine?.system.arch,
    availableAccelerators: runtimeEnvironment?.accelerators
  }).filter((value) => !usesVmvga || value === 'tcg' || value === 'mttcg' || (value === 'whpx' && whpx3d)).map((value) => {
    const label =
      value === 'mttcg' ? 'MTTCG（多线程TCG）'
        : value === 'hvf' ? 'HVF（macOS）'
          : value === 'kvm' ? 'KVM（Linux）'
            : value === 'whpx' ? 'WHPX（Windows）'
              : value === 'hax' ? 'HAX（Windows）'
                : value === 'none' ? 'none'
                  : value.toUpperCase();

    return { value, label };
  }) as Array<{
    value: SakaMachine['system']['accelerator'];
    label: string;
  }>;
  const visibleArchOptions = customArchOptions.map((option) => ({
    ...option,
    label: t(`builder.architectures.${option.value}`)
  }));
  const baseGpuOptions = machine ? gpuOptionsForMachine(machine) : x86GpuOptions;
  const baseNetworkCardOptions = machine ? networkCardOptionsForMachine(machine) : networkCardOptions;
  const visibleDiskInterfaceOptions = machine ? diskInterfaceOptionsForMachine(machine) : diskInterfaceOptions;
  const baseSoundOptions = isCustomTemplate || machine?.system.arch === 'ppc' ? customSoundOptions : soundOptions;
  const selectedAccelerator = machine?.system.accelerator ?? null;
  const selectedMachineType = machine?.system.machine_type ?? null;
  const selectedGpu = machine?.display.gpu ?? null;
  const selectedSoundCard = machine?.system.sound_card ?? null;
  const selectedNetworkCard = machine?.network.card ?? null;
  const customOptionLabel = t('builder.firmware.custom');
  const visibleMachineTypeOptions = withCustomOption(machineTypeOptions, selectedMachineType, customOptionLabel);
  const visibleGpuOptions = withCustomOption(canUseVmvga || usesVmvga || (runtimeEnvironment?.platform === 'android' && machine?.system.arch === 'x86_64')
    ? [...baseGpuOptions, { value: 'vmvga', label: t('builder.labels.vmvga') }]
    : baseGpuOptions, selectedGpu, customOptionLabel);
  const visibleSoundOptions = withCustomOption(baseSoundOptions, selectedSoundCard, customOptionLabel);
  const visibleNetworkCardOptions = withCustomOption(baseNetworkCardOptions, selectedNetworkCard, customOptionLabel);

  useEffect(() => {
    if (!machine || !selectedAccelerator) {
      return;
    }

    if (acceleratorOptions.some((option) => option.value === selectedAccelerator)) {
      return;
    }

    const fallback = acceleratorOptions[0]?.value;
    if (!fallback) {
      return;
    }

    updateDraft((current) => ({
      ...current,
      system: {
        ...current.system,
        accelerator: fallback
      }
    }));
  }, [acceleratorOptions, machine, selectedAccelerator, updateDraft]);

  useEffect(() => {
    if (!machine || !selectedGpu) {
      return;
    }

  }, [machine, selectedGpu, updateDraft]);

  useEffect(() => {
    if (!machine) {
      return;
    }

    if (machine.display.frontend === 'sanaka' && (machine.display.sanaka?.backend ?? 'vnc') === 'vnc') {
      return;
    }

    updateDraft((current) => ({
      ...current,
      display: {
        ...current.display,
        frontend: 'sanaka',
        sanaka: {
          backend: 'vnc',
          scale_mode: current.display.sanaka?.scale_mode ?? 'fit',
          clipboard: current.display.sanaka?.clipboard ?? true
        }
      }
    }));
  }, [machine, updateDraft]);

  useEffect(() => {
    if (!machine?.system.uefi) {
      return;
    }

    if (!supportsUefiForMachine(machine, androidHost)) {
      updateDraft((current) => ({
        ...current,
        system: {
          ...current.system,
          uefi: false
        }
      }));
    }
  }, [androidHost, machine, updateDraft]);

  if (!draft || !machine) {
    return <div className="page-loading">{t('common.loading')}</div>;
  }

  const selectedTemplateKey = machine.template.key;
  const rendererActive = !!(usesVmvga && canUseVmvga);
  const selectGpu = (gpu: string, selected?: SakaMachine['display']['renderer']) => {
    updateDraft(current => ({ ...current,
      system: gpu === 'vmvga' && !(whpx3d && current.system.accelerator === 'whpx')
        ? { ...current.system, accelerator: 'mttcg' } : current.system,
      display: { ...current.display, gpu, ...(selected && { renderer: selected }) }
    }));
  };
  const presets = cpuPresets[machine.system.arch] ?? [];
  const cpuKey = `${machine.id}:${machine.system.arch}`;
  const customCpu = customCpuFor === cpuKey || (cpuModel !== '' && !presets.includes(cpuModel));
  const updateCpu = (cpu_model: string) => updateDraft((current) => ({
    ...current, system: { ...current.system, cpu_model }
  }));
  const audioHint = makeAudioHint(machine.display.frontend, machine.display.sanaka?.backend ?? settings.runtimeDefaults.displayBackendHint, machine.advanced.audio_backend);
  const displayHint = makeDisplayHint(machine);
  const defaultMachineLocation = settings.defaultSaveDirectory || appMeta?.defaultMachineDirectory || '';
  const isEditingExisting = Boolean(draft.filePath);
  const defaultDiskInterface = defaultDiskInterfaceForMachine(machine);
  const supportsUefi = supportsUefiForMachine(machine, androidHost);
  const sanakaUefi = supportsUefi && ['i386','x86_64'].includes(machine.system.arch);
  const primaryActionLabel = isEditingExisting ? t('builder.actions.save') : t('app.create');

  const saveAndOpenDetails = async () => {
    const titleToSave = uniqueTitle || machine.title;
    if (titleToSave !== machine.title) {
      updateDraft((current) => ({ ...current, title: titleToSave }));
    }
    const savedPath = await saveDraft('save', titleToSave);
    if (!savedPath) return;
    navigate(machineRoute(machine.id, savedPath));
  };

  const handleSaveAs = async () => {
    const titleToSave = uniqueTitle || machine.title;
    if (titleToSave !== machine.title) {
      updateDraft((current) => ({ ...current, title: titleToSave }));
    }
    await saveDraft('saveAs', titleToSave);
  };

  return (
    <div className="page page--builder" ref={pageRef}>
      <SwitchGpuDialog open={!!requestedRenderer} available={!!canUseVmvga} close={() => requestRenderer(undefined)}
        accept={() => {
          if (requestedRenderer && canUseVmvga) selectGpu('vmvga', requestedRenderer);
          requestRenderer(undefined);
        }} />
      {builderDialog === 'gpu' && (
        <GpuCompatibility close={(completed) => setBuilderDialog(completed ? 'enhancements' : null)} />
      )}
      {builderDialog === 'enhancements' && <EnhancementsGuide close={() => setBuilderDialog(null)} />}
      <header className="builder-toolbar">
        <button className="icon-button builder-toolbar__back" type="button" onClick={() => navigate(-1)} aria-label={t('app.back')} title={t('app.back')}>
          <BackIcon />
        </button>
        <div className="builder-toolbar__title">
          <div className="builder-toolbar__title-line">
            <h1>{isEditingExisting ? t('builder.editTitle') : t('builder.title')}</h1>
            <StatusChip tone={draft.dirty ? 'warning' : 'success'}>{draft.dirty ? t('common.dirty') : t('common.saved')}</StatusChip>
          </div>
          <p>{isEditingExisting ? machine.title : t('builder.subtitle')}</p>
        </div>
        <div className="builder-toolbar__actions">
          <button className="button button--secondary" type="button" onClick={() => void handleSaveAs()} disabled={isSaveDisabled}>
            {t(window.SanakaNative ? 'builder.actions.saveCopy' : 'builder.actions.saveAs')}
          </button>
          <button className="button button--primary" type="button" onClick={() => void saveAndOpenDetails()} disabled={isSaveDisabled}>
            {primaryActionLabel}
          </button>
        </div>
      </header>

      <div className="builder-grid">
        <div className="builder-main">
          <section className="builder-basics" aria-labelledby="builder-basics-title">
            <header className="builder-basics__header">
              <div><h2 id="builder-basics-title">{t('builder.sections.basic')}</h2><p>{t('builder.descriptions.basic')}</p></div>
              {!isEditingExisting && defaultMachineLocation && <p className="builder-basics__location">{t('notices.defaultMachineLocation')} <strong>{defaultMachineLocation}</strong></p>}
            </header>
            <div className="builder-basics__identity">
              <div className="field">
                <label className="field__label" htmlFor="machine-name-input">{t('builder.labels.name')}</label>
                <div>
                  <input
                    id="machine-name-input"
                    value={machine.title}
                    onChange={(event) => updateDraft((current) => ({ ...current, title: event.target.value }))}
                    style={{ width: '100%', borderColor: isTitleEmpty ? 'var(--danger)' : isTitleDuplicate ? 'var(--warning)' : undefined }}
                  />
                  {isTitleDuplicate && (
                    <span className="field__hint" style={{ marginTop: '6px', display: 'block', fontSize: '0.78rem', color: 'var(--warning)', fontWeight: 500 }}>
                      ⚠️ {t('builder.descriptions.nameDuplicateWarning').replace('<新名称>', uniqueTitle)}
                    </span>
                  )}
                  {isTitleEmpty && (
                    <span className="field__hint" style={{ marginTop: '6px', display: 'block', fontSize: '0.78rem', color: 'var(--danger)', fontWeight: 500 }}>
                      ⚠️ {t('builder.descriptions.nameEmptyWarning')}
                    </span>
                  )}
                </div>
              </div>
              <label className="field builder-basics__notes">
                <span className="field__label">{t('builder.labels.notes')}</span>
                <textarea
                  rows={2}
                  value={machine.meta.notes}
                  onChange={(event) =>
                    updateDraft((current) => ({
                      ...current,
                      meta: { ...current.meta, notes: event.target.value }
                    }))
                  }
                />
              </label>
            </div>
            <div className="builder-basics__templates">
              <span className="field__label">{t('builder.labels.template')}</span>
              <div className="template-grid">
                {templates
                  .filter((entry) => entry.enabled)
                  .map((entry) => {
                    const isActive = entry.key === selectedTemplateKey;
                    return (
                      <button
                        key={entry.key}
                        className={isActive ? 'template-card template-card--active' : 'template-card'}
                        type="button"
                        aria-disabled={isWebMode() && entry.source === 'imported'}
                        onClick={() => {
                          if (isWebMode() && entry.source === 'imported') {
                            showWebModificationNotice(settings.language === 'zh-CN'
                              ? '网页版不能读取主机外部模板，请使用桌面版操作。'
                              : 'Web mode cannot read host templates. Use the desktop app.');
                            return;
                          }
                          void applyTemplateSelection(entry.key);
                        }}
                      >
                        <div className="template-card__header">
                          <span className="template-card__icon">
                            {getTemplateIcon(entry.key)}
                          </span>
                          <strong>{entry.label}</strong>
                        </div>
                        <span>{entry.source === 'builtin' ? t('builder.descriptions.templateBuiltIn') : t('builder.descriptions.templateImported')}</span>
                        {isActive && <span className="template-card__checkbox">✓</span>}
                      </button>
                    );
                  })}
              </div>
            </div>
          </section>

          <SectionCard title={t('builder.sections.boot')} description={t('builder.descriptions.boot')}>
            <div className="field-grid" style={{ marginBottom: '20px' }}>
              <div className="form-row-align">
                <span className="field__label">{t('builder.labels.bootOrder')}</span>
                <MaterialSelect
                  label={t('builder.labels.bootOrder')}
                  value={machine.system.boot_order}
                  options={bootOrderOptions}
                  rawValues={settings.experimental.rawQemuValues}
                  onChange={(nextValue: SakaMachine['system']['boot_order']) => updateDraft((current) => ({ ...current, system: { ...current.system, boot_order: nextValue } }))}
                />
              </div>
              {!(machine.system.uefi && machine.advanced?.firmware?.code_path) && ['x86_64', 'i386'].includes(machine.system.arch) && /^(pc(-.*)?|q35)$/.test(machine.system.machine_type) && (
                [
                  { key: 'bios_hold', title: settings.language === 'zh-CN' ? '开机画面时长' : 'Splash duration',
                    values: [2, 5, 8], labels: settings.language === 'zh-CN' ? ['2 秒', '5 秒', '8 秒'] : ['2 sec', '5 sec', '8 sec'] },
                  { key: 'bios_speed', title: settings.language === 'zh-CN' ? 'BIOS 菜单动画速度' : 'BIOS animation speed',
                    values: [0, 1, 2], labels: settings.language === 'zh-CN' ? ['舒缓', '标准', '快速'] : ['Relaxed', 'Standard', 'Fast'] }
                ] as const
              ).map(({ key, title, values, labels }) => (
                <div className="form-row-align" key={key}>
                  <span className="field__label">{title}</span>
                  <MaterialSelect label={title} value={String(machine.system[key] ?? values[1])}
                    options={values.map((value, i) => ({ value: String(value), label: labels[i] }))}
                    onChange={value => updateDraft(current => ({ ...current, system: { ...current.system, [key]: Number(value) } }))} />
                </div>
              ))}
              <div className="form-row-align form-row-align--top">
                <span className="field__label">{t('builder.labels.iso')}</span>
                <div className="path-picker-card">
                  <span className="path-picker-card__icon">
                    <CDIcon />
                  </span>
                  <span className={`path-picker-card__path ${!machine.media.iso ? 'path-picker-card__path--empty' : ''}`}>
                    {getWebResourceDisplayName(machine.media.iso) || t('builder.descriptions.noImage')}
                  </span>
                  <div className="path-picker-card__actions">
                    <button
                      className="button button--secondary path-picker-card__button"
                      type="button"
                      aria-disabled={isWebMode() && isExternalWebResource(machine.media.iso)}
                      onClick={async () => {
                        if (isWebMode()) {
                          openWebFilePicker('iso', machine.media.iso);
                          return;
                        }
                        const picked = await window.electronAPI.dialogs.pickIso();
                        if (!picked?.path) return;
                        const iso = picked.path;
                        updateDraft((current) => ({ ...current, media: { ...current.media, iso } }));
                      }}
                    >
                      {t('builder.actions.pickIso')}
                    </button>
                    {machine.media.iso && (
                      <button
                        className="button button--ghost path-picker-card__button"
                        type="button"
                        aria-disabled={isWebMode() && isExternalWebResource(machine.media.iso)}
                        onClick={() => {
                          if (isWebMode() && isExternalWebResource(machine.media.iso)) {
                            showWebModificationNotice();
                            return;
                          }
                          updateDraft((current) => ({ ...current, media: { ...current.media, iso: '' } }));
                        }}
                      >
                        {t('builder.actions.clearIso')}
                      </button>
                    )}
                  </div>
                </div>
              </div>
              {androidHost && <small>{settings.language==='zh-CN'
                ? (machine.media.iso && !machine.media.iso.startsWith('cd-ref-') ? '当前光盘使用应用内副本。重新选择原文件可改为直接读取。' : '光盘直接读取原文件，不复制。请保留原文件和访问权限。')
                : (machine.media.iso && !machine.media.iso.startsWith('cd-ref-') ? 'This disc uses an app copy. Select the original to read it directly.' : 'The disc uses the original file. Keep it in place and retain access.')}</small>}
            </div>

            <div>
              <span className="field__label" style={{ display: 'block', marginBottom: '10px' }}>{t('builder.labels.disks')}</span>
              {androidHost && machine.disks.some(d=>d.path.startsWith('disk-ref-')) && <small>{settings.language==='zh-CN'?'外部硬盘直接使用原文件。可写模式下，更改会保存到原件。':'External disks use the original files. Writable disks save changes to the originals.'}</small>}
              <div className="disk-stack">
                {machine.disks.length === 0 ? <div className="empty-inline">{t('builder.descriptions.noDisks')}</div> : null}
                {machine.disks.map((disk, index) => (
                  <div key={disk.id} className="disk-item">
                    <div className="disk-item__icon">
                      <DiskIcon />
                    </div>
                    <div className="disk-item__details">
                      <strong>{getWebResourceDisplayName(disk.path)}</strong>
                      {!window.SanakaNative && !isExternalWebResource(disk.path) && <p>{disk.path}</p>}
                    </div>
                    <div className="disk-item__actions">
                      <div style={{ minWidth: '170px' }}>
                        <MaterialSelect
                          label={t('builder.labels.diskInterface')}
                          value={disk.interface}
                          options={visibleDiskInterfaceOptions}
                          rawValues={settings.experimental.rawQemuValues}
                          onChange={(nextValue: DiskInterface) =>
                            updateDraft((current) => ({
                              ...current,
                              disks: current.disks.map((entry) => (entry.id === disk.id ? { ...entry, interface: nextValue } : entry))
                            }))
                          }
                        />
                      </div>
                      <StatusChip tone={disk.boot ? 'success' : 'default'}>{disk.boot ? 'Boot' : `Disk ${index + 1}`}</StatusChip>
                      <button
                        className="button button--ghost"
                        style={{ padding: '6px', minWidth: 'auto', display: 'inline-flex', color: 'var(--danger)' }}
                        type="button"
                        aria-label="Delete disk"
                        aria-disabled={isWebMode() && isExternalWebResource(disk.path)}
                        onClick={() => {
                          if (isWebMode() && isExternalWebResource(disk.path)) {
                            showWebModificationNotice();
                            return;
                          }
                          updateDraft((current) => ({
                            ...current,
                            disks: current.disks.filter((entry) => entry.id !== disk.id)
                          }));
                        }}
                      >
                        <span style={{ width: '18px', height: '18px', display: 'inline-flex' }}>
                          <TrashIcon />
                        </span>
                      </button>
                    </div>
                  </div>
                ))}
                <button
                  className="button button--secondary"
                  style={{ alignSelf: 'flex-start', marginTop: '4px' }}
                  type="button"
                  onClick={() => setIsDiskManagerOpen(true)}
                >
                  {t('builder.labels.addDisk')}
                </button>
              </div>
            </div>
          </SectionCard>

          <SectionCard title={t('builder.sections.hardware')} description={t('builder.descriptions.hardware')}>
            <div className="field-grid hardware-grid">
              <div className="form-row-align">
                <span className="field__label">{t('builder.labels.arch')}</span>
                <MaterialSelect
                  label={t('builder.labels.arch')}
                  icon={<HardwareIcon name="arch" />}
                  value={machine.system.arch}
                  options={visibleArchOptions}
                  rawValues={settings.experimental.rawQemuValues}
                  onChange={(nextValue: SakaMachine['system']['arch']) => {
                    if (nextValue === machine.system.arch) return;
                    setCustomCpuFor(null);
                    setArchitectureNoticeVisible(['arm', 'riscv64', 'ppc', 'ppc64'].includes(nextValue));
                    updateDraft((current) => {
                      if (current.template.key !== 'linux') {
                        return {
                          ...current,
                          system: {
                            ...current.system,
                            arch: nextValue,
                            cpu_model: '',
                            ...(nextValue === 'aarch64' ? { machine_type: 'virt', uefi: true } : {})
                          }
                        };
                      }

                      const defaults = linuxArchDefaults(nextValue);
                      return {
                        ...current,
                        system: {
                          ...current.system,
                          arch: nextValue,
                          cpu_model: '',
                          machine_type: defaults.machineType,
                          ...(nextValue === 'ppc' ? { cpu_cores: 1, memory_mib: Math.min(current.system.memory_mib, 2048) } : {}),
                          accelerator: defaults.accelerator,
                          sound_card: defaults.soundCard,
                          uefi: nextValue === 'aarch64' || (androidHost && ['arm','riscv64'].includes(nextValue)) || (['x86_64','i386'].includes(nextValue) && current.system.uefi)
                        },
                        display: { ...current.display, gpu: defaults.gpu },
                        network: {
                          ...current.network,
                          enabled: defaults.networkEnabled,
                          card: defaults.networkCard
                        },
                        disks: current.disks.map((disk, index) =>
                          index === 0 && disk.interface !== defaults.diskInterface
                            ? { ...disk, interface: defaults.diskInterface }
                            : disk
                        )
                      };
                    });
                  }}
                />
              </div>
              <div className="form-row-align">
                <span className="field__label">{t('builder.labels.accelerator')}</span>
                <div>
                  <MaterialSelect
                    label={t('builder.labels.accelerator')}
                    icon={<HardwareIcon name="accelerator" />}
                    value={machine.system.accelerator}
                    options={acceleratorOptions}
                    rawValues={settings.experimental.rawQemuValues}
                    onChange={(nextValue: SakaMachine['system']['accelerator']) => updateDraft((current) => ({ ...current, system: { ...current.system, accelerator: nextValue } }))}
                  />
                  {showArchWarning && (
                    <span className="field__hint" style={{ color: 'var(--danger)', marginTop: '8px', display: 'block', fontWeight: 500 }}>
                      ⚠️ {t('builder.descriptions.archMismatchWarning', {
                            hostArch: (appMeta?.arch || '').toUpperCase(),
                            guestArch: machine.system.arch || ''
                          })}
                    </span>
                  )}
                </div>
              </div>
              <div className="form-row-align">
                <span className="field__label">{t('builder.labels.machineType')}</span>
                <MaterialSelect
                  label={t('builder.labels.machineType')}
                  icon={<HardwareIcon name="machine" />}
                  value={machine.system.machine_type}
                  options={visibleMachineTypeOptions}
                  rawValues={settings.experimental.rawQemuValues}
                  onChange={(nextValue: string) => updateDraft((current) => ({ ...current, system: { ...current.system, machine_type: nextValue } }))}
                />
              </div>
              <label className="field form-row-align">
                <span className="field__label">{t('builder.labels.memory')}</span>
                <span className="hardware-input"><HardwareIcon name="memory" />
                <input
                  type="number"
                  min={64}
                  max={262144}
                  aria-invalid={invalidRam}
                  step={64}
                  inputMode="numeric"
                  value={ram}
                  onChange={event => editNumber('memory_mib',event.currentTarget.value)}
                  onBlur={() => { if (!invalidRam) setRamText(undefined); }}
                />
                </span>
              </label>
              {invalidRam && <span className="field__hint" role="alert">64 – 262144 MiB</span>}
              <div className="form-row-align">
                <span className="field__label">{t('builder.labels.cpuModel')}</span>
                <MaterialSelect
                  label={t('builder.labels.cpuModel')}
                  icon={<HardwareIcon name="cpu" />}
                  value={customCpu ? 'custom' : cpuModel}
                  options={[
                    { value: '', label: t('builder.labels.cpuAuto') + (usesVmvga && machine.system.accelerator !== 'whpx' ? ' (max)' : '') },
                    ...presets.map((value) => ({ value, label: value })),
                    { value: 'custom', label: t('builder.labels.cpuCustom') }
                  ]}
                  onChange={(value: string) => {
                    setCustomCpuFor(value === 'custom' ? cpuKey : null);
                    if (value !== 'custom') updateCpu(value);
                  }}
                />
              </div>
              {customCpu && (
                <label className="field form-row-align">
                  <span className="field__label">{t('builder.labels.cpuCustomLabel')}</span>
                  <span className="hardware-input"><HardwareIcon name="custom" />
                  <input type="text" value={cpuModel} aria-invalid={invalidCpu} placeholder={t('builder.labels.cpuAuto')}
                    onChange={(event) => updateCpu(event.target.value)} />
                  </span>
                  {invalidCpu && <span className="field__hint" role="alert" style={{ color: 'var(--danger)' }}>
                    {t('builder.labels.cpuInvalid')}
                  </span>}
                </label>
              )}
              {['tcg','mttcg'].includes(machine.system.accelerator) && <div className="form-row-align">
                <span className="field__label">{settings.language==='zh-CN'?'JIT 缓存':'JIT cache'}</span>
                <MaterialSelect label={settings.language==='zh-CN'?'JIT 缓存':'JIT cache'} icon={<HardwareIcon name="memory" />}
                  value={String(machine.system.jit_cache_mib??0)}
                  options={[{value:'0',label:settings.language==='zh-CN'?'自动':'Automatic'},...[128,256,512,768,1024,1536,2048].map(n=>({value:String(n),label:`${n} MiB`}))]}
                  onChange={(value:string)=>updateDraft(current=>{
                    const system={...current.system};
                    if(value==='0')delete system.jit_cache_mib;else system.jit_cache_mib=Number(value);
                    return {...current,system};
                  })}/>
                <small className="field__hint">{settings.language==='zh-CN'?'保存翻译过的指令。缓存会额外占用设备内存，建议使用自动设置。':'Caches translated instructions using additional host memory. Automatic is recommended.'}</small>
              </div>}
              <label className="field form-row-align">
                <span className="field__label">{t('builder.labels.cpuCores')}</span>
                <span className="hardware-input"><HardwareIcon name="cores" />
                <input
                  type="number"
                  min={1}
                  max={64}
                  aria-invalid={invalidCores}
                  step={1}
                  inputMode="numeric"
                  value={cores}
                  onChange={event => editNumber('cpu_cores',event.currentTarget.value)}
                  onBlur={() => { if (!invalidCores) setCoreText(undefined); }}
                />
                </span>
              </label>
              {invalidCores && <span className="field__hint" role="alert">{t('builder.labels.cpuCores')} 1 – 64</span>}
              <div className="form-row-align">
                <span className="field__label">{t('builder.labels.soundCard')}</span>
                <MaterialSelect
                  label={t('builder.labels.soundCard')}
                  icon={<HardwareIcon name="sound" />}
                  value={machine.system.sound_card}
                  options={visibleSoundOptions}
                  rawValues={settings.experimental.rawQemuValues}
                  onChange={(nextValue: string) => updateDraft((current) => ({ ...current, system: { ...current.system, sound_card: nextValue } }))}
                />
              </div>
              <div className="gpu-options">
                <div className="form-row-align">
                  <span className="field__label">{t('builder.labels.gpu')}</span>
                  <MaterialSelect
                    label={t('builder.labels.gpu')}
                    icon={<HardwareIcon name="gpu" />}
                    value={machine.display.gpu}
                    options={visibleGpuOptions}
                    rawValues={settings.experimental.rawQemuValues}
                    onChange={gpu => selectGpu(gpu)}
                  />
                </div>
                <SettingsDisclosure open={usesVmvga}>
                  <div className="form-row-align vram-row">
                    <span className="field__label">{t('builder.labels.vram')}</span>
                    <VideoMemory value={machine.display.vram_mb}
                      change={size => updateDraft(current => ({ ...current, display: { ...current.display,
                        vram_mb: size
                      } }))} />
                  </div>
                  <div className="field__hint gpu-hint" style={{gridColumn:'1 / -1'}}>
                    {t(canUseVmvga ? (whpx3d ? 'builder.labels.vmvgaWhpx' : 'builder.labels.vmvgaHint') : 'builder.labels.vmvgaMissing')}
                    {androidHost && !usesGL && <button type="button" onClick={()=>setBuilderDialog('gpu')}><HardwareIcon name="test" />测试 Vulkan 兼容性</button>}
                  </div>
                </SettingsDisclosure>
              </div>
            </div>
          </SectionCard>

          <SectionCard title={t('builder.sections.experience')} description={t('builder.descriptions.experience')}>
            <div className="field-grid">
              <div className="form-row-align">
                <span className="field__label">{t('builder.labels.mouseAlignment')}</span>
                <label className="ios-toggle" aria-label={t('builder.labels.mouseAlignment')}>
                  <input
                    checked={machine.peripherals.usb_tablet}
                    type="checkbox"
                    aria-label={t('builder.labels.mouseAlignment')}
                    onChange={(event) => updateDraft((current) => ({ ...current, peripherals: { ...current.peripherals, usb_tablet: event.target.checked } }))}
                  />
                  <span className="ios-toggle__track">
                    <span className="ios-toggle__thumb" />
                  </span>
                </label>
              </div>
              <div className="form-row-align">
                <span className="field__label">{t('builder.labels.clipboardSharing')}</span>
                <label className="ios-toggle" aria-label={t('builder.labels.clipboardSharing')}>
                  <input
                    checked={machine.integration.clipboard.enabled}
                    type="checkbox"
                    aria-label={t('builder.labels.clipboardSharing')}
                    onChange={(event) => {
                      const enabled = event.target.checked;
                      updateDraft((current) => ({
                        ...current,
                        integration: { ...current.integration, clipboard: { ...current.integration.clipboard, enabled } }
                      }));
                      if (enabled) setBuilderDialog('enhancements');
                    }}
                  />
                  <span className="ios-toggle__track">
                    <span className="ios-toggle__thumb" />
                  </span>
                </label>
              </div>
              {machine.integration.clipboard.enabled && (
                <div className="info-panel" style={{ marginTop: '4px' }}>
                  <p style={{ margin: 0, fontSize: '0.85rem', lineHeight: 1.5 }}>
                    {t(window.SanakaNative ? 'builder.descriptions.mobileClipboard' : 'builder.descriptions.clipboardSharingHint')}
                  </p>
                </div>
              )}
            </div>
          </SectionCard>

          <SectionCard title={t('builder.sections.networkDisplay')} description={t('builder.descriptions.networkDisplay')}>
            <div className="field-grid" style={{ marginBottom: '20px' }}>
              <div className="form-row-align">
                <span className="field__label">{t('builder.labels.networkEnabled')}</span>
                <Checkbox
                  checked={machine.network.enabled}
                  onChange={(checked) => updateDraft((current) => ({ ...current, network: { ...current.network, enabled: checked } }))}
                  label={t('builder.labels.networkEnabled')}
                />
              </div>
              {machine.network.enabled && (
                <>
                  <div className="form-row-align">
                    <span className="field__label">{t('builder.labels.networkMode')}</span>
                    <MaterialSelect
                      label={t('builder.labels.networkMode')}
                      value={machine.network.mode}
                      options={networkModeOptions}
                      rawValues={settings.experimental.rawQemuValues}
                      onChange={(nextValue: SakaMachine['network']['mode']) => updateDraft((current) => ({ ...current, network: { ...current.network, mode: nextValue } }))}
                    />
                  </div>
                  <div className="form-row-align">
                    <span className="field__label">{t('builder.labels.networkCard')}</span>
                    <MaterialSelect
                      label={t('builder.labels.networkCard')}
                      value={machine.network.card}
                      options={visibleNetworkCardOptions}
                      rawValues={settings.experimental.rawQemuValues}
                      onChange={(nextValue: string) => updateDraft((current) => ({ ...current, network: { ...current.network, card: nextValue } }))}
                    />
                  </div>
                </>
              )}
            </div>

            {(!isWebMode() || androidHost) && <VncSettings blockSave={setVncPending} key={machine.id} id={machine.id} value={machine.network.vnc}
              change={vnc => updateDraft(current => current.id === machine.id ? { ...current, network: { ...current.network, vnc } } : current)} />}
            <div style={{ marginBottom: '20px' }}>
              <div className="field-grid">
                {(androidHost || runtimeEnvironment?.platform === 'win32') &&
                  <div className="form-row-align renderer-row">
                    <span className="field__label">{t('builder.labels.renderer')}</span>
                    <div className="renderer-picker">
                      <div className="renderer-switch" role={rendererActive ? 'radiogroup' : 'group'} aria-label={t('builder.labels.renderer')}
                        data-locked={!rendererActive} data-mode={renderer}>
                        {(['auto','default','opengl'] as const).map(value => {
                          const gl = value === 'opengl';
                          return <label key={value}>
                            {rendererActive ? <input type="radio" name="vm-renderer" value={value} checked={value === renderer}
                              aria-describedby={value === 'default' ? undefined : `renderer-${value}-hint`}
                              onChange={() => updateDraft(current => ({ ...current, display: { ...current.display, renderer: value } }))} />
                              : <button type="button" aria-haspopup="dialog" onClick={() => requestRenderer(value)} />}
                            <svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinejoin="round" strokeLinecap="round">
                              {value === 'auto' ? <><path d="M10 3c.9 6.4 2.6 8.1 9 9-6.4.9-8.1 2.6-9 9-.9-6.4-2.6-8.1-9-9 6.4-.9 8.1-2.6 9-9Z"/><path d="M19 1v6m-3-3h6m-2 12v4m-2-2h4"/></>
                                : gl ? <><path d="m12 2 9 5v10l-9 5-9-5V7zM3 7l9 5 9-5M12 12v10"/><path d="m7.5 4.5 9 5"/></>
                                : <path d="m12 3 10 5-10 5L2 8zM2 12l10 5 10-5M2 16l10 5 10-5"/>}
                            </svg>
                            {value === 'auto' ? t('builder.labels.rendererAuto') : gl ? 'OpenGL' : androidHost ? 'Vulkan' : 'Direct3D'}
                          </label>;
                        })}
                      </div>
                      <div className="renderer-expand" data-open={rendererActive && renderer === 'auto'} aria-hidden={!rendererActive || renderer !== 'auto'}>
                        <div><div className="renderer-warning renderer-info" role="status" id="renderer-auto-hint">
                          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
                            <circle cx="12" cy="12" r="9.25"/><path d="M12 11v5.5M12 7.5v.2"/>
                          </svg>
                          <span>{t('builder.labels.rendererAutoHint')}</span>
                        </div></div>
                      </div>
                      <div className="renderer-expand" data-open={rendererActive && usesGL} aria-hidden={!rendererActive || !usesGL}>
                        <div><div className="renderer-warning" role="status" id="renderer-opengl-hint">
                          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
                            <path d="M10.3 4a2 2 0 0 1 3.4 0l8.2 14a2 2 0 0 1-1.7 3H3.8a2 2 0 0 1-1.7-3zM12 9v5m0 3v.1"/>
                          </svg>
                          <span>{t('builder.labels.glWarning')}</span>
                        </div></div>
                      </div>
                    </div>
                  </div>}
                <div className="form-row-align form-row-align--top">
                  <span className="field__label">{t('builder.labels.displayFrontend')}</span>
                  <div className="info-panel">
                    <strong>Sanaka</strong>
                    <p>{t('builder.descriptions.displaySanaka')}</p>
                  </div>
                </div>
                <div className="form-row-align form-row-align--top">
                  <span className="field__label">{t('builder.labels.sanakaBackend')}</span>
                  <div className="info-panel">
                    <strong>VNC</strong>
                    <p>{t('builder.descriptions.sanakaBackendVnc')}</p>
                  </div>
                </div>
              </div>
            </div>
          </SectionCard>

          <SectionCard title={t('builder.sections.advanced')} description={t('builder.descriptions.advanced')}>
            <div className="field-grid">
              <div className="uefi-settings">
              <div className="form-row-align">
                <span className="field__label">{t('builder.labels.uefi')}</span>
                <div>
                  <label className="ios-toggle" aria-label={t('builder.labels.uefi')}>
                    <input
                      checked={supportsUefi ? machine.system.uefi : false}
                      disabled={!supportsUefi}
                      type="checkbox"
                      aria-label={t('builder.labels.uefi')}
                      onChange={(event) =>
                        updateDraft((current) => ({
                          ...current,
                          system: {
                            ...current.system,
                            uefi: event.target.checked
                          }
                        }))
                      }
                    />
                    <span className="ios-toggle__track">
                      <span className="ios-toggle__thumb" />
                    </span>
                  </label>
                  <span className="field__hint" style={{ marginTop: '8px', display: 'block' }}>
                    {supportsUefi ? t('builder.descriptions.uefiHint') : t('builder.descriptions.uefiUnavailable')}
                  </span>
                </div>
              </div>

              <SettingsDisclosure open={machine.system.uefi && supportsUefi}>
                <div className="firmware-config">
                  <div className="form-row-align" style={{ marginBottom: '12px' }}>
                    <span className="field__label" style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                      <span style={{ width: '18px', height: '18px', display: 'inline-flex' }}><FirmwareIcon /></span>
                      {t('builder.labels.firmwareSource')}
                    </span>
                    <div className="firmware-switch" data-custom={customFirmware} role="group" aria-label={t('builder.labels.firmwareSource')}>
                      <button
                        aria-pressed={!customFirmware}
                        type="button"
                        aria-disabled={isWebMode() && (
                          isExternalWebResource(machine.advanced.firmware?.code_path)
                          || isExternalWebResource(machine.advanced.firmware?.vars_path)
                        )}
                        onClick={() => {
                          if (isWebMode() && (
                            isExternalWebResource(machine.advanced.firmware?.code_path)
                            || isExternalWebResource(machine.advanced.firmware?.vars_path)
                          )) {
                            showWebModificationNotice();
                            return;
                          }
                          setCustomFirmwareFor(null);
                          updateDraft((current) => ({
                            ...current,
                            advanced: {
                              ...current.advanced,
                              firmware: { code_path: '', vars_path: '' }
                            }
                          }));
                        }}
                      >
                        <HardwareIcon name="firmware" />{sanakaUefi ? 'Sanaka UEFI' : t('builder.firmware.auto')}
                      </button>
                      <button
                        aria-pressed={customFirmware}
                        type="button"
                        onClick={() => {
                          setCustomFirmwareFor(machine.id);
                          if (!machine.advanced.firmware) updateDraft(current => ({ ...current,
                            advanced: { ...current.advanced, firmware: { code_path: '', vars_path: '' } }
                          }));
                        }}
                      >
                        <HardwareIcon name="file" />{t('builder.firmware.custom')}
                      </button>
                    </div>
                  </div>

                  <p className="field__hint firmware-hint" key={String(customFirmware)}>
                    {!customFirmware
                      ? t(sanakaUefi ? 'builder.descriptions.sanakaUefi' : 'builder.descriptions.firmwareAuto')
                      : !machine.advanced.firmware?.code_path ? t('builder.descriptions.firmwareChoose')
                      : !machine.advanced.firmware?.vars_path
                        ? t('builder.descriptions.firmwareCodeOnly')
                        : t('builder.descriptions.firmwareCustom')}
                  </p>

                  <SettingsDisclosure open={customFirmware}>
                  {machine.advanced.firmware?.code_path !== undefined && (
                    <div className="firmware-files">
                      <div className="form-row-align form-row-align--top" style={{ marginBottom: '12px' }}>
                        <span className="field__label">{t('builder.labels.firmwareCode')}</span>
                        <div className="path-picker-card" style={{ flex: 1 }}>
                          <span className="path-picker-card__icon">
                            <FileIcon />
                          </span>
                          <span className={`path-picker-card__path ${!machine.advanced.firmware.code_path ? 'path-picker-card__path--empty' : ''}`}>
                            {getWebResourceDisplayName(machine.advanced.firmware.code_path) || t('builder.descriptions.noFirmwareCode')}
                          </span>
                          <div className="path-picker-card__actions">
                            <button
                              className="button button--secondary path-picker-card__button"
                              type="button"
                              aria-disabled={isWebMode() && isExternalWebResource(machine.advanced.firmware.code_path)}
                              onClick={async () => {
                                if (isWebMode()) {
                                  openWebFilePicker('firmware-code', machine.advanced.firmware?.code_path || '');
                                  return;
                                }
                                const picked = await window.electronAPI.dialogs.pickFirmwareCode();
                                if (!picked?.path) return;
                                updateDraft((current) => ({
                                  ...current,
                                  advanced: {
                                    ...current.advanced,
                                    firmware: {
                                      vars_path: current.advanced.firmware?.vars_path || '',
                                      code_path: picked.path
                                    }
                                  }
                                }));
                              }}
                            >
                              {t('builder.actions.pickFile')}
                            </button>
                            {machine.advanced.firmware.code_path && (
                              <button
                                className="button button--ghost path-picker-card__button"
                                type="button"
                                aria-disabled={isWebMode() && isExternalWebResource(machine.advanced.firmware.code_path)}
                                onClick={() => {
                                  if (isWebMode() && isExternalWebResource(machine.advanced.firmware?.code_path)) {
                                    showWebModificationNotice();
                                    return;
                                  }
                                  updateDraft((current) => ({
                                    ...current,
                                    advanced: {
                                      ...current.advanced,
                                      firmware: {
                                        code_path: '',
                                        vars_path: current.advanced.firmware?.vars_path || ''
                                      }
                                    }
                                  }));
                                }}
                              >
                                {t('builder.actions.clear')}
                              </button>
                            )}
                          </div>
                        </div>
                      </div>
                      {machine.advanced.firmware.code_path && (
                        <span className="field__hint" style={{ display: 'block', marginBottom: '12px', fontSize: '0.78rem', wordBreak: 'break-all' }}>
                          {getWebResourceDisplayName(machine.advanced.firmware.code_path)}
                        </span>
                      )}

                      <div className="form-row-align form-row-align--top">
                        <span className="field__label">{t('builder.labels.firmwareVars')}</span>
                        <div className="path-picker-card" style={{ flex: 1 }}>
                          <span className="path-picker-card__icon">
                            <FileIcon />
                          </span>
                          <span className={`path-picker-card__path ${!machine.advanced.firmware.vars_path ? 'path-picker-card__path--empty' : ''}`}>
                            {getWebResourceDisplayName(machine.advanced.firmware.vars_path) || t('builder.descriptions.noFirmwareVars')}
                          </span>
                          <div className="path-picker-card__actions">
                            <button
                              className="button button--secondary path-picker-card__button"
                              type="button"
                              aria-disabled={isWebMode() && isExternalWebResource(machine.advanced.firmware.vars_path)}
                              onClick={async () => {
                                if (isWebMode()) {
                                  openWebFilePicker('firmware-vars', machine.advanced.firmware?.vars_path || '');
                                  return;
                                }
                                const picked = await window.electronAPI.dialogs.pickFirmwareVars();
                                if (!picked?.path) return;
                                updateDraft((current) => ({
                                  ...current,
                                  advanced: {
                                    ...current.advanced,
                                    firmware: {
                                      code_path: current.advanced.firmware?.code_path || '',
                                      vars_path: picked.path
                                    }
                                  }
                                }));
                              }}
                            >
                              {t('builder.actions.pickFile')}
                            </button>
                            {machine.advanced.firmware.vars_path && (
                              <button
                                className="button button--ghost path-picker-card__button"
                                type="button"
                                aria-disabled={isWebMode() && isExternalWebResource(machine.advanced.firmware.vars_path)}
                                onClick={() => {
                                  if (isWebMode() && isExternalWebResource(machine.advanced.firmware?.vars_path)) {
                                    showWebModificationNotice();
                                    return;
                                  }
                                  updateDraft((current) => ({
                                    ...current,
                                    advanced: {
                                      ...current.advanced,
                                      firmware: {
                                        code_path: current.advanced.firmware?.code_path || '',
                                        vars_path: ''
                                      }
                                    }
                                  }));
                                }}
                              >
                                {t('builder.actions.clear')}
                              </button>
                            )}
                          </div>
                        </div>
                      </div>
                      {machine.advanced.firmware.vars_path && (
                        <span className="field__hint" style={{ display: 'block', marginTop: '8px', fontSize: '0.78rem', wordBreak: 'break-all' }}>
                          {getWebResourceDisplayName(machine.advanced.firmware.vars_path)}
                        </span>
                      )}
                    </div>
                  )}
                  </SettingsDisclosure>
                </div>
              </SettingsDisclosure>
              </div>

              <div className="form-row-align">
                <span className="field__label">{t('builder.labels.audioBackend')}</span>
                <MaterialSelect
                  label={t('builder.labels.audioBackend')}
                  value={machine.advanced.audio_backend}
                  options={audioBackendOptions}
                  rawValues={settings.experimental.rawQemuValues}
                  onChange={(nextValue: SakaMachine['advanced']['audio_backend']) => updateDraft((current) => ({ ...current, advanced: { ...current.advanced, audio_backend: nextValue } }))}
                />
              </div>
              <div className="qemu-args-list__wrapper">
                {invalidCpu ? <span className="field__hint">{t('builder.labels.cpuInvalid')}</span> : <QemuArgsList
                  machine={machine}
                  onChange={(next) => {
                    if (next.system.cpu_model !== cpuModel) setCustomCpuFor(null);
                    updateDraft(() => next);
                  }}
                  t={t}
                />}
              </div>
            </div>
          </SectionCard>
        </div>

        <aside className="builder-aside">
          <SectionCard title={t('builder.summary.title')}>
            <div className="spec-list" style={{ display: 'flex', flexDirection: 'column' }}>
              <div className="spec-row">
                <span className="spec-row__label">
                  <span className="spec-row__icon"><CustomIcon /></span>
                  {t('builder.summary.machine')}
                </span>
                <span className="spec-row__value">{machine.title}</span>
              </div>
              <div className="spec-row">
                <span className="spec-row__label">
                  <span className="spec-row__icon"><WindowsIcon /></span>
                  {t('builder.summary.template')}
                </span>
                <span className="spec-row__value">{machine.template.label}</span>
              </div>
              <div className="spec-row">
                <span className="spec-row__label">
                  <span className="spec-row__icon"><CPUIcon /></span>
                  {t('builder.summary.compute')}
                </span>
                <span className="spec-row__value">{`${machine.system.cpu_cores} CPU · ${machine.system.memory_mib} MiB`}</span>
              </div>
              <div className="spec-row">
                <span className="spec-row__label">
                  <span className="spec-row__icon"><MonitorIcon /></span>
                  {t('builder.summary.display')}
                </span>
                <span className="spec-row__value">{displayHint}</span>
              </div>
              <div className="spec-row">
                <span className="spec-row__label">
                  <span className="spec-row__icon"><SpeakerIcon /></span>
                  {t('builder.summary.audio')}
                </span>
                <span className="spec-row__value">{audioHint}</span>
              </div>
              <div className="spec-row">
                <span className="spec-row__label">
                  <span className="spec-row__icon"><DiskIcon /></span>
                  {t('builder.summary.disks')}
                </span>
                <span className="spec-row__value">{machine.disks.length}</span>
              </div>
              <div className="spec-row">
                <span className="spec-row__label">
                  <span className="spec-row__icon"><NetworkIcon /></span>
                  {t('builder.summary.network')}
                </span>
                <span className="spec-row__value">{machine.network.enabled ? `${machine.network.mode}` : t('common.disabled')}</span>
              </div>
            </div>
          </SectionCard>

          <SectionCard title={t('builder.summary.warnings')}>
            <div className="warning-stack">
              {warnings.map((warning) => (
                <div key={warning} className="warning-panel">
                  <span className="warning-panel__icon">
                    <AlertIcon />
                  </span>
                  <span>{warning}</span>
                </div>
              ))}
              {warnings.length === 0 ? (
                <div className="empty-inline" style={{ color: 'var(--success)', background: 'rgba(27, 122, 88, 0.06)', border: '1px solid rgba(27, 122, 88, 0.15)' }}>
                  {t('builder.descriptions.cleanWarnings')}
                </div>
              ) : null}
            </div>
          </SectionCard>
        </aside>
      </div>

      <DiskImageManager
        isOpen={isDiskManagerOpen}
        onClose={() => setIsDiskManagerOpen(false)}
        existingDisks={machine.disks}
        onDisksChange={(newDisks) => updateDraft((current) => ({ ...current, disks: newDisks as SakaMachine['disks'] }))}
        defaultInterface={defaultDiskInterface}
        bundlePath={draft.filePath || (window.SanakaNative ? `/machines/${machine.id}` : undefined)}
        machineId={machine.id}
        rawQemuValues={settings.experimental.rawQemuValues}
      />
      {draft.filePath && webFilePicker && (
        <WebFilePickerDialog
          open
          machineRef={draft.filePath}
          directory="Media"
          accept={webFilePicker === 'iso' ? '.iso,.img' : '.fd,.bin,.rom,.img'}
          onClose={() => setWebFilePicker(null)}
          onSelect={(relativePath) => {
            if (webFilePicker === 'iso') {
              updateDraft((current) => ({ ...current, media: { ...current.media, iso: relativePath } }));
            } else if (webFilePicker === 'firmware-code') {
              updateDraft((current) => ({
                ...current,
                advanced: {
                  ...current.advanced,
                  firmware: { code_path: relativePath, vars_path: current.advanced.firmware?.vars_path || '' }
                }
              }));
            } else {
              updateDraft((current) => ({
                ...current,
                advanced: {
                  ...current.advanced,
                  firmware: { code_path: current.advanced.firmware?.code_path || '', vars_path: relativePath }
                }
              }));
            }
            setWebFilePicker(null);
          }}
        />
      )}
      <Toast
        message={t('builder.descriptions.additionalArchConfiguration')}
        visible={architectureNoticeVisible}
        onClose={() => setArchitectureNoticeVisible(false)}
        duration={4000}
      />
      <button
        className={showFloatingSave ? 'builder-floating-save builder-floating-save--visible' : 'builder-floating-save'}
        type="button"
        onClick={() => void saveAndOpenDetails()}
        disabled={isSaveDisabled}
        aria-label={primaryActionLabel}
        aria-hidden={!showFloatingSave}
        tabIndex={showFloatingSave ? 0 : -1}
        title={primaryActionLabel}
      >
        <CheckIcon />
      </button>
    </div>
  );
}
