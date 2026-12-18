// The native service prepares firmware and a separate writable NVRAM for each machine.
export function resolveUefiFirmware(_binary, _type, arch, _dir, custom) {
  if (!['x86_64','i386','arm','aarch64','riscv64'].includes(arch)) throw new Error('此架构不支持 UEFI，请关闭 UEFI');
  if (['arm','aarch64','riscv64'].includes(arch) && !/^virt(?:-[0-9.]+)?$/.test(_type)) throw new Error('此架构的 UEFI 需要 virt 机器类型');
  const code = arch === 'riscv64' ? 'riscv' : arch;
  const vars = ['x86_64','i386'].includes(arch) ? 'uefi-vars.fd' : `uefi-${arch}-vars.fd`;
  return {
    codePath: custom?.code_path || `bios/edk2-${code}-code.fd`,
    varsPath: custom?.vars_path || (custom?.code_path ? '' : vars)
  };
}

export function deriveStableMacAddress(id) {
  return window.SanakaNative.mac(id);
}

export const isX86MachineType = type => type === 'q35' || type === 'pc' || type.startsWith('pc-');
export const resolveQemuShareDir = () => null;
