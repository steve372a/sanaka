const { createReadStream, promises: fs } = require('node:fs');
const { createHash } = require('node:crypto');
const path = require('node:path');
const { stringify, parse } = require('smol-toml');
const { buildArtifactFileName } = require('./artifact-names');
const { detectUpdateChannel, normalizeManifest } = require('../runtime/UpdateService');
const { version } = require('../package.json');

// Produce a candidate only. The updater continues to read the reviewed files in updates/.
async function desktopUpdate(directory, repository, tag = `v${version}`, {deferMac = false} = {}) {
  if (deferMac && version !== '0.9.0-beta') throw Error('Partial release only supported for 0.9.0 Beta');
  if (!/^[\w.-]+\/[\w.-]+$/.test(repository)) throw Error('Invalid repository');
  if (![ `v${version}`, `v${version.replace('-beta', '(beta)')}` ].includes(tag)) {
    throw Error(`Release tag ${tag} does not match Sanaka ${version}`);
  }
  const base = `https://github.com/${repository}/releases`;
  const ref = encodeURIComponent(tag).replaceAll('(', '%28').replaceAll(')', '%29');
  const assets = [];
  for (const [platform, arch, ext] of [
    ['win32','x64','exe'], ['darwin','arm64','dmg'], ['linux','x64','deb'], ['linux','arm64','deb'],
    ['android','arm64','apk']
  ]) {
    if (deferMac && platform === 'darwin') continue;
    const name = buildArtifactFileName({platform, arch, ext, version});
    const file = path.join(directory, name);
    const stat = await fs.lstat(file);
    if (!stat.isFile() || !stat.size) throw Error(`Missing or empty installer: ${name}`);
    const hash = createHash('sha256');
    for await (const chunk of createReadStream(file)) hash.update(chunk);
    assets.push({platform, arch, file_name:name, size:stat.size, sha256:hash.digest('hex'), url:`${base}/download/${ref}/${name}`});
  }
  const channel = detectUpdateChannel(version);
  const content = stringify({version, channel, mandatory:false, pub_date:new Date().toISOString().slice(0,10),
    url:`${base}/tag/${ref}`, title:`Sanaka ${version}`, notes:version === '0.9.0-beta'
      ? (deferMac ? 'macOS 版暂缓发布，请 Mac 用户继续使用原版本。\n' : '') + '新增 Android ARM64 版、Sanaka BIOS 和 UEFI、Remote 共享、镜像分区管理及运行实况。\n改进双浏览器观看同一虚拟机时的残影恢复（#8）。请先关闭虚拟机并备份重要数据。'
      : `Sanaka ${version} 的更新说明见发布页。`, assets});
  normalizeManifest(parse(content));
  return {name:`${channel}.toml`, content};
}

module.exports = { desktopUpdate };
if (require.main === module) {
  const [, , directory, repository, tag] = process.argv;
  desktopUpdate(directory, repository, tag, {deferMac:process.argv[5] === '--defer-mac'}).then(({name, content}) =>
    fs.writeFile(path.join(directory, name), content, {flag:'wx'})).catch(error => {
    console.error(error); process.exitCode = 1;
  });
}
