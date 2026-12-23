// @vitest-environment node
import { it, expect } from 'vitest';
import { createHash } from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { parse } from 'smol-toml';
import { normalizeManifest } from '../runtime/UpdateService';
import { desktopUpdate } from './desktop-update';
import pkg from '../package.json';

it('builds an updater-compatible manifest only with all five matching installers', async () => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'sanaka-update-'));
  try {
    const generate = tag => desktopUpdate(directory, 'steve372a/sanaka', tag);
    const version = pkg.version.replaceAll('-', '');
    for (const suffix of ['win-x64.exe','macos-aarch64.dmg','linux-amd64.deb']) {
      await fs.writeFile(path.join(directory, `sanaka-${version}-${suffix}`), suffix);
    }
    await expect(generate()).rejects.toThrow('linux-aarch64.deb');
    const arm = path.join(directory, `sanaka-${version}-linux-aarch64.deb`);
    await fs.writeFile(arm, '');
    await expect(generate()).rejects.toThrow('empty installer');
    await fs.writeFile(arm, 'ARM');
    await expect(generate()).rejects.toThrow('android-arm64.apk');
    await fs.writeFile(path.join(directory,`sanaka-${version}-android-arm64.apk`),'Android');
    await expect(generate('v0.0.0-old')).rejects.toThrow('does not match');
    const {name, content} = await generate();
    const manifest = normalizeManifest(parse(content));
    expect(name).toBe(`${manifest.channel}.toml`);
    expect(manifest.version).toBe(pkg.version);
    expect(manifest.assets.map(a => `${a.platform}/${a.arch}`)).toEqual(['win32/x64','darwin/arm64','linux/x64','linux/arm64','android/arm64']);
    for (const asset of manifest.assets) {
      const data = await fs.readFile(path.join(directory, asset.fileName));
      expect(asset.url).toBe(`https://github.com/steve372a/sanaka/releases/download/v${pkg.version}/${asset.fileName}`);
      expect(asset.size).toBe(data.length);
      expect(asset.sha256).toBe(createHash('sha256').update(data).digest('hex'));
    }
    if (pkg.version === '0.9.0-beta') {
      await fs.unlink(path.join(directory, `sanaka-${version}-macos-aarch64.dmg`));
      await expect(generate()).rejects.toThrow('macos-aarch64.dmg');
      const partial = await desktopUpdate(directory, 'steve372a/sanaka', undefined, {deferMac:true});
      const beta = normalizeManifest(parse(partial.content));
      expect(beta.assets).toEqual(manifest.assets.filter(asset => asset.platform !== 'darwin'));
      expect(beta.notes).toContain('macOS 版暂缓发布');
    }
  } finally { await fs.rm(directory, {recursive:true, force:true}); }
});
