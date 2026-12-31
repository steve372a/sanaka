import type { DiskInterface, DiskImageFormat, SakaMachine } from '../domain/schemas';

export const imageFormats = [
  { value: 'qcow2', label: 'QCOW2 (QEMU)' },
  { value: 'qed', label: 'QED (QEMU Enhanced)' },
  { value: 'qcow', label: 'QCOW (Legacy)' },
  { value: 'vmdk', label: 'VMDK (VMware)' },
  { value: 'vpc', label: 'VHD (Virtual PC)' },
  { value: 'vdi', label: 'VDI (VirtualBox)' },
  { value: 'raw', label: 'IMG (Raw)' }
] as const;

export type ImageFormat = typeof imageFormats[number]['value'];
export function inferFormatFromPath(filePath: string): ImageFormat {
  const ext = filePath.split('.').pop()?.toLowerCase() || 'raw';
  const formatMap: Record<string, ImageFormat> = {
    qcow2: 'qcow2',
    qed: 'qed',
    qcow: 'qcow',
    vmdk: 'vmdk',
    vhd: 'vpc',
    vpc: 'vpc',
    vdi: 'vdi',
    img: 'raw',
    raw: 'raw'
  };
  return formatMap[ext] || 'raw';
}

export type ImageDisk = SakaMachine['disks'][number];
export const basename = (path: string) => path.split(/[/\\]/).pop() || path;
export const imageName = (path: string) => basename(path).replace(/\.[^.]+$/, '');
export function diskPath(name: string, format: DiskImageFormat) {
  const ext = format === 'raw' ? 'img' : format;
  return `Disks/${name.trim().replace(new RegExp(`\\.${ext}$`, 'i'), '')}.${ext}`;
}
export function validImage(name: string, size: number) {
  return !!name.trim() && !/[\\/:*?"<>|]/.test(name) && !/^\.+$/.test(name.trim()) && Number.isFinite(size) && size >= 1;
}
export function importedDisk(path: string, bus: DiskInterface, boot: boolean, format = inferFormatFromPath(path)): ImageDisk {
  return {id:`disk-${globalThis.crypto?.randomUUID?.() ?? `${Date.now()}-${Math.random().toString(36).slice(2)}`}`, path, format, interface:bus, boot, readonly:false,
    storage_mode:'external', source_path:'', image_options:{compression:false, sparse:false, preallocate:false}};
}
export function plannedDisk(name: string, size: number, bus: DiskInterface, boot: boolean,
  format: DiskImageFormat = 'qcow2', unit: 'GB'|'MB' = 'GB', preallocate = false): ImageDisk {
  return {...importedDisk(diskPath(name,format), bus, boot, format), storage_mode:'managed', pending_create:{size,unit},
    image_options:{compression:false, sparse:false, preallocate}};
}
