// These binaries live on the release, never in a source checkout.
const fs = require('node:fs');
const path = require('node:path');
const { createHash } = require('node:crypto');
const { Readable } = require('node:stream');
const { pipeline } = require('node:stream/promises');
const tag = 'v0.9.0-beta';
const repo = 'steve372a/sanaka';
const files = {
  'iso/sanaka-tools.iso': 'b91be396e320dab38d65363df041dcaa1e7e12193ef1d09325335c53b0655266',
  'sanaka-tools/dist/setup.exe': 'fd1b98971efabaca57a60b3180eb4f0eb49ceeb3bd01cd0adeef1b49d1e848c7'
};
async function hash(file) {
  const h = createHash('sha256');
  for await (const chunk of fs.createReadStream(file)) h.update(chunk);
  return h.digest('hex');
}
async function restore(relative, expected) {
  const file = path.resolve(__dirname, '..', relative);
  const name = path.basename(file);
  if (fs.existsSync(file)) {
    if (await hash(file) !== expected) throw Error(`Local ${relative} differs from ${tag}. Move it aside before restoring.`);
    return;
  }
  let url = `https://github.com/${repo}/releases/download/${tag}/${name}`;
  const headers = {};
  if (process.env.GITHUB_ACTIONS && process.env.GH_TOKEN && process.env.GITHUB_REPOSITORY === repo) {
    // A tag build may run before the release draft becomes public.
    headers.Authorization = `Bearer ${process.env.GH_TOKEN}`;
    const index = await fetch(`https://api.github.com/repos/${repo}/releases?per_page=100`, {headers});
    if (!index.ok) throw Error(`Release list HTTP ${index.status}`);
    const asset = (await index.json()).find(r => r.tag_name === tag)?.assets.find(a => a.name === name);
    if (!asset) throw Error(`Missing ${tag}/${name}`);
    url = `https://api.github.com/repos/${repo}/releases/assets/${asset.id}`;
    headers.Accept = 'application/octet-stream';
  }
  await fs.promises.mkdir(path.dirname(file), {recursive:true});
  const temp = `${file}.${process.pid}.part`;
  try {
    const res = await fetch(url, {headers,signal:AbortSignal.timeout(900000)});
    if (!res.ok) throw Error(`${name} HTTP ${res.status}`);
    await pipeline(Readable.fromWeb(res.body), fs.createWriteStream(temp, {flags:'wx'}));
    if (await hash(temp) !== expected) throw Error(`${name} SHA-256 mismatch`);
    await fs.promises.link(temp, file);
  } finally { await fs.promises.rm(temp, {force:true}); }
}
async function main() {
  for (const [file, sha] of Object.entries(files)) {
    if (process.argv.includes('--iso') && !file.endsWith('.iso')) continue;
    if (process.argv.includes('--missing') && fs.existsSync(path.resolve(__dirname,'..',file))) continue;
    await restore(file, sha);
    console.log('Verified', file);
  }
}
main().catch(err => {console.error(err.message); process.exitCode = 1;});
