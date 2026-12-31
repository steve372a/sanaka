const fs = require('node:fs');
const path = require('node:path');
const { createHash } = require('node:crypto');
const asar = require('@electron/asar');

// Verify the files Electron will actually open, including lazy renderer chunks.
// Checking only for index.html misses stale builds and missing runtime modules.
async function digest(file) {
  const hash = createHash('sha256');
  for await (const chunk of fs.createReadStream(file)) hash.update(chunk);
  return hash.digest('hex');
}

async function verifyDesktop(resources, platform, root = path.resolve(__dirname, '..')) {
  const archive = path.join(resources, 'app.asar');
  const version = JSON.parse(fs.readFileSync(path.join(root, 'package.json'))).version;
  if (JSON.parse(asar.extractFile(archive, 'package.json')).version !== version) {
    throw Error('Packaged Sanaka version does not match package.json');
  }
  const sources = new Set(['main.js', 'preload.js', 'dist/index.html', 'dist/web.html']);
  for (const entry of fs.readdirSync(path.join(root, 'runtime'))) {
    if (entry.endsWith('.json') || (entry.endsWith('.js') && !entry.endsWith('.test.js'))) sources.add(`runtime/${entry}`);
  }
  const assets = fs.readdirSync(path.join(root, 'dist/assets'), {recursive:true, withFileTypes:true});
  for (const ext of ['.js', '.css']) {
    if (!assets.some(entry => entry.isFile() && entry.name.endsWith(ext))) throw Error(`Missing desktop ${ext} assets`);
  }
  for (const entry of assets) {
    if (entry.isFile()) sources.add(path.relative(root, path.join(entry.parentPath,entry.name)).split(path.sep).join('/'));
  }
  for (const file of sources) {
    if (!asar.extractFile(archive, path.normalize(file)).equals(fs.readFileSync(path.join(root, file)))) {
      throw Error(`Stale packaged module: ${file}`);
    }
  }
  const shared = ['iso/sanaka-tools.iso','iso/sanaka-tools-linux.iso','firmware/disk/linux','firmware/disk/initrd',
    'firmware/edk2/edk2-i386-vars.fd','firmware/edk2/edk2-i386-code.fd','firmware/edk2/edk2-x86_64-code.fd'];
  for (const lang of ['chn','eng']) {
    shared.push(`firmware/bios-sanaka-${lang}.bin`, `firmware/sanaka-i386-${lang}.efi`, `firmware/sanaka-x86_64-${lang}.efi`);
  }
  for (const file of shared) {
    const original = path.join(root, file);
    if (!fs.statSync(original).size || await digest(original) !== await digest(path.join(resources, file))) {
      throw Error(`Stale or empty packaged resource: ${file}`);
    }
  }
  const suffix = platform === 'win32' ? '.exe' : '';
  const helpers = ['sanaka-folder', 'qemu/bin/sanaka-usb'];
  if (platform === 'win32') helpers.push('sanaka_files');
  if (platform === 'linux') helpers.push('sanaka-drag');
  if (platform === 'darwin') helpers.push('sanaka-drag.node');
  if (platform !== 'linux') helpers.push('qemu/bin/qemu-img','qemu/bin/qemu-system-x86_64','qemu/bin/qemu-system-i386');
  for (const name of helpers) {
    const file = path.join(resources, name+suffix);
    if (!fs.statSync(file).size) throw Error(`Empty helper: ${file}`);
    fs.accessSync(file, fs.constants.X_OK);
  }
  console.log(`[${platform}] Sanaka ${version}: ${sources.size} application files, ${shared.length} shared resources and ${helpers.length} executables verified`);
}

module.exports = {verifyDesktop};
if (require.main === module) verifyDesktop(process.argv[2], process.platform).catch(error => {
  console.error(error); process.exitCode = 1;
});
