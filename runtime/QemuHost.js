const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

function isX86MachineType(machineType) {
  return machineType === 'q35' || machineType === 'pc' || machineType.startsWith('pc-');
}

function ensureFile(filePath) {
  return typeof filePath === 'string' && filePath.length > 0 && fs.existsSync(filePath);
}

function deriveStableMacAddress(machineId) {
  const digest = crypto.createHash('sha256').update(String(machineId || 'sanaka')).digest();
  const bytes = [0x52, 0x54, 0x00, digest[0], digest[1], digest[2]];
  return bytes.map((value) => value.toString(16).padStart(2, '0')).join(':');
}

function resolveQemuShareDir(binaryPath) {
  const candidates = [
    path.resolve(path.dirname(binaryPath), '../share/qemu'),
    path.resolve(path.dirname(binaryPath), 'share'),
    path.resolve(path.dirname(binaryPath), '../share'),
    '/usr/share/qemu',
    '/usr/local/share/qemu',
    '/opt/homebrew/share/qemu'
  ];

  return candidates.find((candidate) => fs.existsSync(candidate)) || null;
}

function resolveFirmwarePair(customFirmware, runtimeDir, guestArch, autoCodeCandidates, autoVarsCandidates) {
  const customCodePath = customFirmware?.code_path || '';
  const customVarsPath = customFirmware?.vars_path || '';

  if (customCodePath) {
    if (!ensureFile(customCodePath)) {
      throw new Error(`UEFI firmware code file was not found: ${customCodePath}`);
    }

    if (customVarsPath) {
      if (!ensureFile(customVarsPath)) {
        throw new Error(`UEFI firmware vars file was not found: ${customVarsPath}`);
      }
      return {
        codePath: customCodePath,
        varsPath: customVarsPath
      };
    }

    return {
      codePath: customCodePath,
      varsPath: ''
    };
  }

  const codePath = autoCodeCandidates.find(ensureFile);
  const varsTemplatePath = autoVarsCandidates.find(ensureFile);

  if (!codePath) {
    throw new Error('UEFI firmware was not found. Install firmware files or provide a custom pflash CODE file.');
  }

  if (!varsTemplatePath) {
    return {
      codePath,
      varsPath: ''
    };
  }

  const varsPath = path.join(runtimeDir, `uefi-${guestArch}-vars.fd`);
  if (!fs.existsSync(varsPath)) {
    fs.copyFileSync(varsTemplatePath, varsPath);
  }

  return {
    codePath,
    varsPath
  };
}

function resolveUefiFirmware(binaryPath, machineType, guestArch, runtimeDir, customFirmware, bundledEdk2) {
  const shareDir = resolveQemuShareDir(binaryPath);

  if (guestArch === 'x86_64' || guestArch === 'i386') {
    if (!isX86MachineType(machineType)) {
      throw new Error(`UEFI requires a PC-compatible machine type. Current machine type: ${machineType}.`);
    }

    // An external QEMU may provide only X64 OVMF or a Secure Boot build. Keep
    // code and NVRAM paired with the IA32/X64 EFI launchers we ship.
    if (bundledEdk2 && !customFirmware?.code_path) {
      const code = path.join(bundledEdk2, `edk2-${guestArch}-code.fd`);
      const vars = path.join(bundledEdk2, 'edk2-i386-vars.fd');
      if (!ensureFile(code) || !ensureFile(vars)) throw new Error('Sanaka UEFI firmware is incomplete.');
      return resolveFirmwarePair(null, runtimeDir, guestArch, [code], [vars]);
    }
    const autoCodeCandidates = shareDir
      ? [
          guestArch === 'x86_64'
            ? path.join(shareDir, 'edk2-x86_64-code.fd')
            : path.join(shareDir, 'edk2-i386-code.fd')
        ]
      : [];
    const autoVarsCandidates = shareDir
      ? [
          path.join(shareDir, 'edk2-i386-vars.fd')
        ]
      : [];

    return resolveFirmwarePair(customFirmware, runtimeDir, guestArch, autoCodeCandidates, autoVarsCandidates);
  }

  if (guestArch === 'aarch64' || guestArch === 'arm') {
    if (machineType !== 'virt') {
      throw new Error(`UEFI for ${guestArch} requires the virt machine type. Current machine type: ${machineType}.`);
    }

    const autoCodeCandidates = [
      '/opt/homebrew/share/qemu/edk2-aarch64-code.fd',
      '/usr/local/share/qemu/edk2-aarch64-code.fd',
      '/usr/share/qemu/edk2-aarch64-code.fd',
      '/opt/homebrew/share/qemu/AAVMF_CODE.fd',
      '/usr/local/share/qemu/AAVMF_CODE.fd',
      '/usr/share/qemu/AAVMF_CODE.fd',
      '/opt/homebrew/share/qemu/QEMU_EFI.fd',
      '/usr/local/share/qemu/QEMU_EFI.fd',
      '/usr/share/qemu/QEMU_EFI.fd'
    ];
    const autoVarsCandidates = [
      '/opt/homebrew/share/qemu/edk2-arm-vars.fd',
      '/usr/local/share/qemu/edk2-arm-vars.fd',
      '/usr/share/qemu/edk2-arm-vars.fd',
      '/opt/homebrew/share/qemu/AAVMF_VARS.fd',
      '/usr/local/share/qemu/AAVMF_VARS.fd',
      '/usr/share/qemu/AAVMF_VARS.fd'
    ];

    return resolveFirmwarePair(customFirmware, runtimeDir, guestArch, autoCodeCandidates, autoVarsCandidates);
  }

  throw new Error(`UEFI is not supported yet for ${guestArch} machines.`);
}

module.exports = { isX86MachineType, deriveStableMacAddress, resolveQemuShareDir, resolveUefiFirmware };
