const { isX86MachineType, deriveStableMacAddress, resolveQemuShareDir, resolveUefiFirmware } = require('./QemuHost');
const videoMemory = require('./videoMemory.json');
const VMVGA_PREFIX = 'vmvga,3d=on,vgpu=9,vgamem_mb=';
const VMVGA_DEVICE = VMVGA_PREFIX + videoMemory.defaultMb;

function vmvgaMemory(device) {
  return videoMemory.steps.find(size => device === VMVGA_PREFIX + size);
}

function tokenizeUserArgs(input) {
  const tokens = [];
  const source = String(input || '').trim();
  if (!source) {
    return tokens;
  }

  let current = '';
  let quote = null;

  for (let index = 0; index < source.length; index += 1) {
    const char = source[index];

    if (quote) {
      if (char === quote) {
        quote = null;
      } else if (char === '\\' && index + 1 < source.length) {
        index += 1;
        current += source[index];
      } else {
        current += char;
      }
      continue;
    }

    if (char === '"' || char === '\'') {
      quote = char;
      continue;
    }

    if (/\s/.test(char)) {
      if (current) {
        tokens.push(current);
        current = '';
      }
      continue;
    }

    current += char;
  }

  if (current) {
    tokens.push(current);
  }

  return tokens;
}

function splitAdvancedUserArgs(tokens) {
  const passthroughArgs = [];
  const passthroughIndexes = [];
  const userNetdevExtras = [];
  let cpuModel;

  for (let index = 0; index < tokens.length; index++) {
    const token = tokens[index];
    if (token === '-cpu' || token === '--cpu') {
      cpuModel = tokens[++index];
      if (!cpuModel || cpuModel.startsWith('-')) throw new Error('Missing CPU model after -cpu.');
      continue;
    }
    if (typeof token === 'string' && (token.startsWith('hostfwd=') || token.startsWith('guestfwd='))) {
      userNetdevExtras.push(token);
      continue;
    }
    passthroughArgs.push(token);
    passthroughIndexes.push(index);
  }

  return {
    passthroughArgs,
    passthroughIndexes,
    cpuModel,
    userNetdevExtras
  };
}

function guestFamily(guestArch) {
  if (guestArch === 'x86_64' || guestArch === 'i386') {
    return 'x86';
  }
  if (guestArch === 'aarch64' || guestArch === 'arm') {
    return 'arm';
  }
  if (guestArch === 'ppc' || guestArch === 'ppc64') {
    return 'ppc';
  }
  return guestArch;
}

function isQemu1100(versionString) {
  const version = String(versionString || '');
  return /\b11\.0\.0\b/.test(version);
}

function hostFamily(hostArch) {
  if (hostArch === 'x64' || hostArch === 'ia32') {
    return 'x86';
  }
  if (hostArch === 'arm64' || hostArch === 'arm') {
    return 'arm';
  }
  return hostArch;
}

function resolveBinaryKey(machineArch) {
  if (machineArch === 'x86_64') return 'x86_64';
  if (machineArch === 'i386') return 'i386';
  if (machineArch === 'aarch64') return 'aarch64';
  if (machineArch === 'arm') return 'arm';
  return machineArch;
}

function chooseAccelerator(requested, platform, guestArch, hostArch, availableAccelerators) {
  const platformDefault = platform === 'darwin' ? 'hvf' : platform === 'linux' ? 'kvm' : platform === 'win32' ? 'whpx' : 'tcg';
  const familyMatches = guestFamily(guestArch) === hostFamily(hostArch);

  if (requested) {
    return requested;
  }

  if (!familyMatches) {
    return 'tcg';
  }

  return availableAccelerators.includes(platformDefault) ? platformDefault : 'tcg';
}

function mapAcceleratorArg(accelerator) {
  if (accelerator === 'mttcg') {
    return 'tcg,thread=multi';
  }
  if (!accelerator || accelerator === 'none') {
    return 'tcg';
  }
  return accelerator;
}

function mapBootOrder(bootOrder) {
  if (bootOrder === 'cdrom') return 'd';
  if (bootOrder === 'disk') return 'c';
  if (bootOrder === 'floppy') return 'a';
  return null;
}

// A launch-only fw_cfg record shared with firmware/info.h. Use the original
// display names, before Windows path proxies or Android private media IDs.
// Fixed-width hex keeps commas, spaces and non-ASCII text out of QEMU options.
function biosInfo(machine, accelerator, renderer) {
  const basename = value => String(value || '').split(/[\\/]/).pop();
  const disks = machine.disks || [];
  const primary = disks.find(d => d.boot) || disks[0];
  const fields = [machine.title, basename(primary?.path),
    basename(machine.media?.iso), basename(machine.media?.floppy),
    basename(disks.find(d => d !== primary)?.path),
    machine.system.cpu_cores || 2, `${machine.system.memory_mib || 2048} MiB`,
    String(accelerator || machine.system.accelerator).toUpperCase()];
  const encode = value => {
    let chars = Array.from(String(value || ''));
    if (chars.length > 40) chars = [...chars.slice(0, 26), '.', '.', '.', ...chars.slice(-11)];
    return chars.map(c => {
      const code = c.codePointAt(0);
      return (code > 65535 || code < 32 ? 63 : code).toString(16).padStart(4, '0');
    }).join('');
  };
  const backend = machine.display.gpu !== 'vmvga' ? 'S' : renderer === 'opengl' ? 'G' : renderer === 'vulkan' ? 'V' : 'D';
  return `name=opt/sanaka/info,string=1${backend}:` + fields.map(encode).join(':');
}

function normalizeQemuFilePath(filePath, hostPlatform) {
  const value = String(filePath || '');
  if (!value) {
    return '';
  }
  if (hostPlatform === 'win32') {
    return value.replace(/\\/g, '/');
  }
  return value;
}

function mapAudioDevice(machine, audioBackend, hostPlatform) {
  const soundCard = machine.system?.sound_card || 'intel-hda';
  const resolvedBackend =
    !audioBackend || audioBackend === 'auto'
      ? (hostPlatform === 'darwin'
        ? 'coreaudio'
        : hostPlatform === 'win32'
          ? 'directsound'
          : 'none')
      : audioBackend;

  if (resolvedBackend === 'none' || resolvedBackend === 'spice') {
    if (soundCard === 'intel-hda') {
      return ['-device', 'intel-hda', '-device', 'hda-duplex'];
    }
    if (soundCard === 'ac97') {
      return ['-device', 'AC97'];
    }
    if (soundCard === 'sb16') {
      return ['-device', 'sb16'];
    }
    if (soundCard === 'virtio-sound-pci') {
      return ['-device', 'virtio-sound-pci'];
    }
    return [];
  }

  const audiodevType =
    resolvedBackend === 'coreaudio' ? 'coreaudio'
      : resolvedBackend === 'pulseaudio' ? 'pa'
        : resolvedBackend === 'pipewire' ? 'pipewire'
          : resolvedBackend === 'directsound' ? 'dsound'
            : null;

  if (!audiodevType) {
    return [];
  }

  if (soundCard === 'intel-hda') {
    const options = audiodevType === 'dsound' && machine.template?.key === 'win7'
      ? 'dsound,id=audio0,out.frequency=48000,timer-period=5000,out.buffer-length=80000'
      : `${audiodevType},id=audio0`;
    return ['-audiodev', options, '-device', 'intel-hda', '-device', 'hda-duplex,audiodev=audio0'];
  }

  if (soundCard === 'ac97') {
    return ['-audiodev', `${audiodevType},id=audio0`, '-device', 'AC97,audiodev=audio0'];
  }

  if (soundCard === 'virtio-sound-pci') {
    return ['-audiodev', `${audiodevType},id=audio0`, '-device', 'virtio-sound-pci,audiodev=audio0'];
  }

  if (soundCard === 'sb16') {
    return ['-audiodev', `${audiodevType},id=audio0`, '-device', 'sb16,audiodev=audio0'];
  }

  return [];
}

function buildDisplayArgs(machineArch, gpu, vram) {
  if (machineArch === 'ppc') {
    if (gpu === 'cirrus-vga') return ['-vga', 'cirrus'];
    return ['-vga', 'std'];
  }

  if (gpu === 'virtio-vga') return ['-vga', 'none', '-device', 'virtio-vga'];
  if (gpu === 'virtio-gpu-pci') return ['-device', 'virtio-gpu-pci'];
  if (gpu === 'cirrus-vga') return ['-vga', 'cirrus'];
  if (gpu === 'vmware-svga') return ['-vga', 'vmware'];
  if (gpu === 'vmvga') {
    const device = videoMemory.steps.includes(vram) ? VMVGA_PREFIX + vram : VMVGA_DEVICE;
    return ['-vga', 'none', '-device', device];
  }
  if (gpu === 'qxl') return ['-vga', 'qxl'];
  if (gpu === 'std' || gpu === 'VGA') return ['-vga', 'std'];
  return ['-vga', 'std'];
}

function defaultMachineType(machineArch) {
  if (machineArch === 'aarch64' || machineArch === 'arm') {
    return 'virt';
  }
  if (machineArch === 'riscv64') {
    return 'virt';
  }
  if (machineArch === 'x86_64' || machineArch === 'i386') {
    return 'pc-q35-9.2';
  }
  if (machineArch === 'ppc') {
    return 'mac99';
  }
  if (machineArch === 'ppc64') {
    return 'pseries';
  }
  return '';
}

function isQ35MachineType(machineType) {
  return machineType === 'q35' || machineType.startsWith('pc-q35');
}

function isPowerMacMachineType(machineType) {
  return machineType === 'mac99'
    || machineType === 'g3beige'
    || machineType.startsWith('mac99-')
    || machineType.startsWith('g3beige-');
}

function isPSeriesMachineType(machineType) {
  return machineType === 'pseries' || machineType.startsWith('pseries-');
}

function resolveScsiController(machineArch, machineType) {
  if ((machineArch === 'ppc' || machineArch === 'ppc64') && isPSeriesMachineType(machineType)) {
    return 'spapr-vscsi,id=scsi0';
  }
  return 'virtio-scsi-pci,id=scsi0';
}

function resolveCdromAttachment(machineArch, machineType) {
  if (machineArch === 'x86_64' || machineArch === 'i386') {
    if (isQ35MachineType(machineType)) {
      return {
        controller: 'ahci',
        device: 'ide-cd,id=cdrom0,drive=cd0,bus=ahci0.0'
      };
    }

    return {
      controller: null,
      device: 'ide-cd,id=cdrom0,drive=cd0,bus=ide.1'
    };
  }

  if (machineArch === 'ppc' && isPowerMacMachineType(machineType)) {
    return {
      controller: null,
      device: 'ide-cd,id=cdrom0,drive=cd0,bus=ide.1'
    };
  }

  return {
    controller: 'scsi',
    device: 'scsi-cd,drive=cd0,bus=scsi0.0'
  };
}

function resolveDiskAttachment(machineArch, machineType, disk, index) {
  const requestedInterface = disk.interface || 'virtio';
  const sataBusOffset = 1;

  if (machineArch === 'x86_64' || machineArch === 'i386') {
    if (requestedInterface === 'scsi') {
      return {
        controller: 'scsi',
        device: `scsi-hd,drive=drive${index},bus=scsi0.0`
      };
    }

    if (requestedInterface === 'sata' || (requestedInterface === 'ide' && isQ35MachineType(machineType))) {
      return {
        controller: 'ahci',
        device: `ide-hd,drive=drive${index},bus=ahci0.${index + sataBusOffset}`
      };
    }

    if (requestedInterface === 'ide') {
      return {
        controller: null,
        device: `ide-hd,drive=drive${index},bus=ide.${index}`
      };
    }

    return {
      controller: null,
      device: `virtio-blk-pci,drive=drive${index}`
    };
  }

  if (machineArch === 'ppc' && isPowerMacMachineType(machineType)) {
    if (requestedInterface === 'scsi') {
      return {
        controller: 'scsi',
        device: `scsi-hd,drive=drive${index},bus=scsi0.0`
      };
    }

    if (requestedInterface === 'ide' || requestedInterface === 'sata') {
      return {
        controller: null,
        device: `ide-hd,drive=drive${index},bus=ide.${index}`
      };
    }
  }

  if (requestedInterface === 'virtio') {
    return {
      controller: null,
      device: `virtio-blk-pci,drive=drive${index}`
    };
  }

  return {
    controller: 'scsi',
    device: `scsi-hd,drive=drive${index},bus=scsi0.0`
  };
}

class QemuCommandBuilder {
  build({ machine, environment, runtimePaths, displayConfig, host }) {
    const guestArch = machine.system.arch;

    if (!guestArch || guestArch === 'none') {
      throw new Error('Machine architecture is not configured yet.');
    }
    if (!machine.system?.accelerator || machine.system.accelerator === 'none') {
      throw new Error('Machine accelerator is not configured yet.');
    }
    if (!machine.system?.machine_type || machine.system.machine_type === 'none') {
      throw new Error('Machine type is not configured yet.');
    }
    if (!machine.display?.gpu) {
      throw new Error('Machine display device is not configured yet.');
    }

    const vmvga = machine.display.gpu === 'vmvga';
    if (vmvga) {
      if (!['win32', 'android'].includes(host.platform) || !['i386','x86_64'].includes(guestArch) || !isX86MachineType(machine.system.machine_type)) {
        throw new Error('VMware SVGA 3D requires a Windows host or Android 3D runtime and an x86 PC guest.');
      }
      const hardware = machine.system.accelerator === 'whpx' && host.platform === 'win32'
        && hostFamily(host.arch) === 'x86' && environment.binaries.vmvga?.whpx;
      if (!hardware && !['tcg', 'mttcg'].includes(machine.system.accelerator)) {
        throw new Error('此 3D 引擎不支持所选加速方式，请选择 TCG 或多线程 TCG。');
      }
      if (!environment.binaries.vmvga?.path || !environment.binaries.vmvga.found) {
        throw new Error('VMware SVGA 3D is unavailable. Select a Sanaka build with VMVGA or switch to Standard VGA.');
      }
    }
    const binaryKey = vmvga ? 'vmvga' : resolveBinaryKey(guestArch);
    const binary = environment.binaries[binaryKey];

    if (!binary?.found || !binary.path) {
      throw new Error(`QEMU binary for ${guestArch} is not available.`);
    }

    const accelerator = chooseAccelerator(
      machine.system.accelerator,
      host.platform,
      guestArch,
      host.arch,
      environment.accelerators
    );

    const displayFrontend = 'sanaka';
    const displayBackend = 'vnc';
    const args = [];
    const embeddedMac = host.platform === 'darwin' && binary.path.includes('/Contents/Resources/qemu/bin/');
    const qemuShareDir = host.platform === 'win32' || embeddedMac ? resolveQemuShareDir(binary.path) : null;
    if (qemuShareDir) {
      args.push('-L', normalizeQemuFilePath(qemuShareDir, host.platform));
    }
    args.push('-name', machine.title, '-display', 'none');
    const machineType = machine.system?.machine_type || defaultMachineType(guestArch);

    if (machineType) {
      args.push('-machine', vmvga ? `${machineType},vmport=on` : machineType);
    }

    if (guestFamily(guestArch) === 'x86' && isQemu1100(binary.version)) {
      args.push('-global', 'apic.vapic=off');
    }

    const jit = machine.system.jit_cache_mib;
    const cache = ['tcg','mttcg'].includes(accelerator) && [128,256,512,768,1024,1536,2048].includes(jit);
    args.push('-accel', mapAcceleratorArg(accelerator) + (cache ? `,tb-size=${jit}` : ''));
    const tokenizedUserArgs = tokenizeUserArgs(machine.advanced?.qemu_args || '');
    const { passthroughArgs, userNetdevExtras, cpuModel: legacyCpu } = splitAdvancedUserArgs(tokenizedUserArgs);
    const android = host.platform === 'android';
    const defaultCpu = android && guestArch === 'aarch64' && machineType.startsWith('virt') ? 'cortex-a57' : '';
    const cpuModel = (machine.system.cpu_model ?? legacyCpu)?.trim()
      || (vmvga ? (guestArch === 'i386' ? 'qemu32' : accelerator === 'whpx' ? 'qemu64,-svm' : 'max') : defaultCpu);
    if (cpuModel) {
      if (/^[-,]|[\x00\r\n]|^help$|^[^,]*\s/i.test(cpuModel)) throw new Error('Invalid CPU model.');
      args.push('-cpu', cpuModel);
    }

    args.push('-m', String(machine.system?.memory_mib || 2048));
    args.push('-smp', String(machine.system?.cpu_cores || 2));

    const bootOrder = mapBootOrder(machine.system.boot_order);
    if (bootOrder) {
      args.push('-boot', `order=${bootOrder}`);
    }

    if (android) {
      args.push('-monitor', 'stdio');
    } else {
      const qmpAddress = runtimePaths.qmp.transport === 'unix'
        ? `unix:${runtimePaths.qmp.path},server=on,wait=off`
        : `tcp:${runtimePaths.qmp.host}:${runtimePaths.qmp.port},server=on,wait=off`;
      args.push('-qmp', qmpAddress);
    }

    const sanaka = host.biosDir && ['x86_64','i386'].includes(guestArch) && isX86MachineType(machineType)
      && !(machine.system?.uefi && machine.advanced?.firmware?.code_path)
      && !passthroughArgs.some(arg => /^--?(bios|pflash|kernel|initrd|append|readconfig)(=|$)|(?:^|,)(?:firmware=|if=pflash|pflash[01]=|splash=)/.test(arg));
    if (machine.system?.uefi) {
      const firmware = (host.resolveUefiFirmware || resolveUefiFirmware)(
        binary.path,
        machineType,
        guestArch,
        runtimePaths.runtimeDir,
        machine.advanced?.firmware,
        sanaka ? host.bundledEdk2 || (host.platform === 'linux' ? `${host.biosDir}/edk2` : undefined) : undefined
      );
      args.push('-drive', `if=pflash,format=raw,readonly=on,file=${normalizeQemuFilePath(firmware.codePath, host.platform)}`);
      if (firmware.varsPath) {
        args.push('-drive', `if=pflash,format=raw,file=${normalizeQemuFilePath(firmware.varsPath, host.platform)}`);
      }
    }
    if (sanaka) {
      const language = /^zh(?:[-_]|$)/i.test(host.language || '') ? 'chn' : 'eng';
      if (machine.system.uefi) args.push('-kernel', normalizeQemuFilePath(`${host.biosDir}/sanaka-${guestArch}-${language}.efi`, host.platform));
      else args.push('-bios', normalizeQemuFilePath(`${host.biosDir}/bios-sanaka-${language}.bin`, host.platform));
      const { bios_hold, bios_speed } = machine.system;
      args.push('-fw_cfg', `name=opt/sanaka/hold,string=${[2, 5, 8].includes(bios_hold) ? bios_hold : 5}`,
        '-fw_cfg', `name=opt/sanaka/speed,string=${[0, 1, 2].includes(bios_speed) ? bios_speed : 1}`);
    }

    if (machine.display.gpu !== 'none') {
      args.push(...buildDisplayArgs(guestArch, machine.display.gpu, machine.display.vram_mb));
    }

    const cdromAttachment = resolveCdromAttachment(guestArch, machineType);
    args.push('-drive', `if=none,id=cd0,media=cdrom,readonly=on,file=${normalizeQemuFilePath(machine.media?.iso || '', host.platform)}`);

    if (machine.media?.floppy) {
      args.push('-drive', `if=none,id=floppy0,media=disk,format=raw,file=${normalizeQemuFilePath(machine.media.floppy, host.platform)}`);
      args.push('-device', 'floppy,id=floppy-device0,drive=floppy0');
    }

    let needsScsiController = cdromAttachment.controller === 'scsi';
    let needsSataController = cdromAttachment.controller === 'ahci';
    const diskAttachments = (machine.disks || []).map((disk, index) => {
      const attachment = resolveDiskAttachment(guestArch, machineType, disk, index);
      if (attachment.controller === 'scsi') {
        needsScsiController = true;
      }
      if (attachment.controller === 'ahci') {
        needsSataController = true;
      }
      return attachment;
    });

    if (needsScsiController) {
      const win7Sas = guestArch === 'x86_64' && machine.template?.key === 'win7';
      args.push('-device', win7Sas ? 'mptsas1068,id=scsi0' : resolveScsiController(guestArch, machineType));
    }

    if (needsSataController) {
      args.push('-device', 'ich9-ahci,id=ahci0');
    }

    args.push('-device', cdromAttachment.device);

    (machine.disks || []).forEach((disk, index) => {
      const driveId = `drive${index}`;
      const driveArgs = [`file=${normalizeQemuFilePath(disk.path, host.platform)}`, `format=${disk.format || 'qcow2'}`, `id=${driveId}`, 'if=none'];
      if (disk.readonly) {
        driveArgs.push('readonly=on');
      }
      args.push('-drive', driveArgs.join(','));
      args.push('-device', diskAttachments[index].device);
    });

    if (userNetdevExtras.length > 0) {
      if (!machine.network?.enabled) {
        throw new Error('hostfwd/guestfwd requires Sanaka machine networking to be enabled.');
      }
      if (machine.network.mode !== 'user') {
        throw new Error('hostfwd/guestfwd is only supported with User networking.');
      }
    }

    if (machine.network?.enabled) {
      if (!machine.network.card || machine.network.card === 'none') {
        throw new Error('Machine network card is not configured yet.');
      }
      if (machine.network.mode === 'bridge' && host.platform !== 'linux') {
        throw new Error('Bridge networking is only supported in the first runtime version on Linux hosts.');
      }

      const netdevParts =
        machine.network.mode === 'bridge'
          ? ['bridge,id=net0']
          : ['user,id=net0'];
      if (machine.network.mode === 'user' && userNetdevExtras.length > 0) {
        netdevParts.push(...userNetdevExtras);
      }
      const netdev = netdevParts.join(',');
      const machineMac = deriveStableMacAddress(machine.id);
      // A NIC option ROM can take over VGA during local boot fallback. Keep explicit PXE requests.
      const pxe = passthroughArgs.some((arg,i) => (arg.startsWith('-boot=') || passthroughArgs[i-1] === '-boot') && /(?:^|=)[acdn]*n/.test(arg));
      const rom = sanaka && !pxe ? ',romfile=' : '';
      args.push('-netdev', netdev, '-device', `${machine.network.card},netdev=net0,mac=${machineMac}${rom}`);
    } else if (android || vmvga || machine.template?.key === 'win7' || (sanaka && !passthroughArgs.some(arg=>/^--?(?:nic|net|netdev)(?:=|$)/.test(arg)))) {
      args.push('-nic', 'none');
    }

    if (machine.peripherals?.usb_tablet) {
      if ((android && ['arm', 'aarch64', 'riscv64', 'ppc64'].includes(guestArch)) ||
          (guestArch === 'aarch64' && machineType === 'virt' && !passthroughArgs.some(a => /xhci|ehci/.test(a)))) {
        args.push('-device', 'qemu-xhci,id=xhci', '-device', 'usb-tablet,bus=xhci.0', '-device', 'usb-kbd,bus=xhci.0');
      } else {
        args.push('-usb', '-device', 'usb-tablet');
      }
    } else if (['x86_64','i386'].includes(guestArch) && isX86MachineType(machineType) && !passthroughArgs.includes('-usb')) {
      args.push('-usb');
    }

    // macOS and Linux PC guests already have -usb. Keep their device layout
    // stable so installing a new host build does not invalidate VM snapshots.
    if ((android || host.platform==='win32') && !passthroughArgs.some(a=>/xhci|ehci/.test(a))) {
      if (['x86_64','i386'].includes(guestArch) && isX86MachineType(machineType)) {
        args.push('-device',machine.template?.key==='win11'?'qemu-xhci,id=snxhci':'usb-ehci,id=snehci');
      } else if (['arm','aarch64','riscv64','ppc64'].includes(guestArch) && !args.includes('qemu-xhci,id=xhci') && /^(virt|pseries)(-|$)/.test(machineType)) {
        args.push('-device','qemu-xhci,id=snxhci');
      }
    }

    if (android) {
      const audio = mapAudioDevice(machine, 'none', 'android');
      if (audio.length) {
        audio[audio.length - 1] += ',audiodev=audio0';
        args.push('-audiodev', 'wav,id=audio0,path=audio.pipe,out.frequency=48000,timer-period=5000', ...audio);
      }
      args.push('-vnc', 'unix:screen.sock');
      if (!passthroughArgs.includes('-rtc')) args.push('-rtc', 'base=localtime');
    } else {
      args.push(...mapAudioDevice(machine, machine.advanced?.audio_backend, host.platform));
      args.push('-vnc', `127.0.0.1:${displayConfig.displayNumber},websocket=${displayConfig.websocketPort}`);
    }

    args.push(...passthroughArgs);

    return {
      binaryPath: binary.path,
      args,
      accelerator,
      display: {
        frontend: displayFrontend,
        backend: displayBackend,
        port: displayBackend === 'vnc' ? displayConfig.port : displayConfig.port,
        websocketPort: displayBackend === 'vnc' ? displayConfig.websocketPort : undefined
      }
    };
  }
}

module.exports = {
  biosInfo,
  VMVGA_DEVICE,
  vmvgaMemory,
  QemuCommandBuilder,
  chooseAccelerator,
  resolveBinaryKey,
  tokenizeUserArgs,
  buildDisplayArgs,
  resolveUefiFirmware,
  splitAdvancedUserArgs,
  deriveStableMacAddress,
  normalizeQemuFilePath
};
