// @vitest-environment node
import { expect, it } from 'vitest';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import asar from '@electron/asar';
import { verifyDesktop } from './verify-desktop';

async function write(root, name, contents = name) {
  const file = path.join(root, name);
  await fs.mkdir(path.dirname(file), {recursive: true});
  await fs.writeFile(file, contents, {mode: 0o755});
}

it.each(['linux', 'darwin', 'win32'])('rejects mismatched %s desktop packages', async platform => {
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'sanaka-verify-'));
  const root = path.join(tmp, 'app');
  const resources = path.join(tmp, 'resources');
  const archive = path.join(resources, 'app.asar');
  const verify = () => verifyDesktop(resources, platform, root);
  try {
    await write(root, 'package.json', '{"version":"1.0.0"}');
    for (const file of ['main.js','preload.js','runtime/Remote.js','dist/index.html','dist/web.html',
      'dist/assets/style.css','dist/assets/lazy/usb.js']) await write(root, file);
    const shared = ['iso/sanaka-tools.iso','iso/sanaka-tools-linux.iso','firmware/disk/linux','firmware/disk/initrd',
      'firmware/edk2/edk2-i386-vars.fd','firmware/edk2/edk2-i386-code.fd','firmware/edk2/edk2-x86_64-code.fd'];
    for (const lang of ['chn','eng']) {
      shared.push(`firmware/bios-sanaka-${lang}.bin`, `firmware/sanaka-i386-${lang}.efi`, `firmware/sanaka-x86_64-${lang}.efi`);
    }
    for (const file of shared) await write(resources, file);
    const suffix = platform === 'win32' ? '.exe' : '';
    const usb = `qemu/bin/sanaka-usb${suffix}`;
    await write(resources, usb);
    await write(resources, `sanaka-folder${suffix}`);
    if (platform === 'win32') await write(resources, 'sanaka_files.exe');
    const drag = platform === 'linux' ? 'sanaka-drag' : 'sanaka-drag.node';
    if (platform !== 'win32') await write(resources, drag);
    if (platform !== 'linux') {
      for (const tool of ['qemu-img','qemu-system-i386','qemu-system-x86_64']) {
        await write(resources, `qemu/bin/${tool}${suffix}`);
      }
    }
    await asar.createPackage(root, archive);
    for (const file of shared) await write(root, file);
    await verify();
    for (const file of ['dist/assets/lazy/usb.js', 'runtime/Remote.js', 'iso/sanaka-tools.iso', 'firmware/sanaka-i386-eng.efi']) {
      await write(root, file, 'updated');
      await expect(verify()).rejects.toThrow(file);
      await write(root, file);
    }
    if (platform !== 'win32') {
      await fs.unlink(path.join(resources, drag));
      await expect(verify()).rejects.toThrow(drag);
      await write(resources, drag);
    }
    await fs.unlink(path.join(resources, usb));
    await expect(verify()).rejects.toThrow('sanaka-usb');
    await write(root, 'package.json', '{"version":"1.0.1"}');
    await expect(verify()).rejects.toThrow('version');
  } finally {
    asar.uncache(archive);
    await fs.rm(tmp, {recursive: true, force: true});
  }
});
