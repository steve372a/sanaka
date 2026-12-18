export function resolveUefiFirmware(binary: string, type: string, arch: string, dir: string,
  custom?: {code_path?: string; vars_path?: string}): {codePath: string; varsPath: string};
export function deriveStableMacAddress(id: string): string;
export function isX86MachineType(type: string): boolean;
export function resolveQemuShareDir(): null;
