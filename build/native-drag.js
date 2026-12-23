const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

function buildDrag(out, platform = process.platform, arch = process.arch) {
  if (platform === 'win32') return;
  if (platform !== process.platform || !['darwin', 'linux'].includes(platform)) throw Error('Build drag support on the target OS');
  fs.mkdirSync(out, {recursive:true});
  const src = path.join(__dirname, '../scripts');
  const flags = ['-O2', '-Wall', '-Wextra'];
  if (platform === 'linux') {
    const pkg = execFileSync(process.env.PKG_CONFIG || 'pkg-config', ['--cflags', '--libs', 'fuse3'], {encoding:'utf8'});
    execFileSync(process.env.CC || 'cc', [...flags, '-std=c11', path.join(src, 'drag-linux.c'),
      ...pkg.trim().split(/\s+/), '-pthread', '-o', path.join(out, 'sanaka-drag')], {stdio:'inherit'});
    return;
  }
  const include = [process.env.NODE_INCLUDE_DIR, path.resolve(path.dirname(process.execPath), '../include/node'),
    '/opt/homebrew/include/node', '/usr/local/include/node'].find(p => p && fs.existsSync(path.join(p, 'node_api.h')));
  if (!include) throw Error('Set NODE_INCLUDE_DIR to the directory containing node_api.h');
  const file = path.join(out, 'sanaka-drag.node');
  const targets = arch === 'universal' ? ['arm64','x86_64'] : [arch === 'x64' ? 'x86_64' : arch];
  execFileSync('xcrun', ['clang', ...flags, ...targets.flatMap(cpu => ['-arch',cpu]), '-fobjc-arc','-fblocks',
    '-bundle','-undefined','dynamic_lookup','-mmacosx-version-min=12.0','-framework','AppKit',
    '-framework','UniformTypeIdentifiers',`-I${include}`,'-DNAPI_VERSION=8', path.join(src,'drag-macos.m'),'-o',file], {stdio:'inherit'});
  fs.chmodSync(file, 0o755);
}

module.exports = {buildDrag};
if (require.main === module) buildDrag(path.resolve(__dirname, '../release/native'));
