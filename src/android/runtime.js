import { QemuCommandBuilder, biosInfo } from '../../runtime/QemuCommandBuilder';
import { resolveUefiFirmware } from './QemuHost';
import { applyControlledEdit, buildArgList, buildFullQemuCommandArgs, normalizeCustomArgs, removeControlledArg } from '../../runtime/QemuArgsSync';

const guests = ['x86_64', 'i386', 'aarch64', 'arm', 'riscv64', 'ppc', 'ppc64'];
const binaries = Object.fromEntries(guests.map(arch => [arch, { found: true, path: `qemu-system-${arch}` }]));
const hasVmvga = typeof window !== 'undefined' && window.SanakaNative && JSON.parse(window.SanakaNative.read('snapshot') || '{}').vmvga;
if (hasVmvga) binaries.vmvga = binaries.x86_64;
const environment = { accelerators: ['tcg', 'mttcg'], binaries };
const builder = new QemuCommandBuilder();

// Only private leaf names ever reach QEMU. The service checks them again before launch.
function leaf(ref) {
  return ref ? ref.split('/')[0] : '';
}

export function command(machine, preview = false) {
  const m = structuredClone(machine);
  if (!guests.includes(m.system.arch)) throw new Error('请选择虚拟机的系统架构');
  if (!environment.accelerators.includes(m.system.accelerator)) throw new Error('手机上请选择 TCG 或 MTTCG 加速');
  if (m.network.enabled && m.network.mode !== 'user') throw new Error('Android 暂不支持桥接，请使用用户网络');
  if (m.display.gpu === 'vmvga' && (!hasVmvga || !['i386','x86_64'].includes(m.system.arch))) throw new Error('VMware SVGA 3D 需要 Vulkan 或 OpenGL 运行组件和 x86 虚拟机');
  if (m.advanced.audio_backend !== 'auto' && !preview) throw new Error('手机上请将音频后端设为自动');
  m.media.iso = leaf(m.media.iso);
  m.media.floppy = leaf(m.media.floppy);
  if (m.advanced.firmware) {
    m.advanced.firmware.code_path = leaf(m.advanced.firmware.code_path);
    m.advanced.firmware.vars_path = leaf(m.advanced.firmware.vars_path);
  }
  for (const disk of m.disks) {
    if (disk.pending_create && preview) continue;
    disk.path = leaf(disk.path);
    disk.format = disk.path.split('.').pop();
  }
  const language = JSON.parse(window.SanakaNative?.read('settings') || '{}').language ?? 'zh-CN';
  const result = builder.build({ machine: m, environment, host: { platform: 'android', language, biosDir: 'bios', resolveUefiFirmware },
    runtimePaths: { runtimeDir: '.' }, displayConfig: {} });
  if (!preview && result.args.some(arg => arg.startsWith('name=opt/sanaka/hold,string='))) {
    result.args.push('-fw_cfg', biosInfo(machine, result.accelerator, m.display.renderer === 'opengl' ? 'opengl' : 'vulkan'));
  }
  return result;
}

function controlled(machine) {
  return machine ? { ok: true, machine, args: buildArgList(machine) } : { ok: false, error: '请检查参数值' };
}
export const runtime = {
  getRuntimeEnvironment: async () => ({ ...environment, available: true, platform: 'android',
    arch: JSON.parse(window.SanakaNative.read('snapshot')).arch }),
  getFullQemuCommand: async machine => {
    try { return { args: buildFullQemuCommandArgs(machine, environment, command(machine, true)) }; }
    catch {
      // Incomplete drafts still need editable arguments, including custom lines.
      let index = 0;
      return { args: buildArgList(machine).map(item => ({ ...item, editable: true,
        editPrefix: item.bindingKey ? item.raw.split(' ')[0] : undefined,
        isCustom: item.source === 'custom', customIndex: item.source === 'custom' ? index++ : undefined })) };
    }
  },
  applyControlledQemuArgEdit: async ({ machine, bindingKey, raw }) => controlled(applyControlledEdit(machine, bindingKey, raw)),
  removeControlledQemuArg: async ({ machine, bindingKey }) => controlled(removeControlledArg(machine, bindingKey)),
  normalizeCustomQemuArgs: async ({ machine, customArgs }) => ({ ok: true, ...normalizeCustomArgs(machine, customArgs) })
};
