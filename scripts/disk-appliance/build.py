"""Build an offline disk maintenance initramfs from Alpine packages."""
import base64, concurrent.futures, gzip, hashlib, os, re, stat, subprocess, tarfile, urllib.request, zlib
from pathlib import Path

here = Path(__file__).resolve().parent
root = here.parents[1]
import argparse
parser = argparse.ArgumentParser()
parser.add_argument('--arch',choices=['x86_64','aarch64'],default='x86_64')
arch = parser.parse_args().arch
build = Path(os.environ.get('SANAKA_BUILD_DIR',root/'release'))
cache = build / ('disk-pkgs' if arch=='x86_64' else 'disk-pkgs-arm64')
cache.mkdir(parents=True, exist_ok=True)
out = root / 'firmware' / ('disk' if arch=='x86_64' else 'disk-arm64')
out.mkdir(exist_ok=True)

def fetch(name):
    p = cache / name
    if p.exists(): return p
    for host in ('dl-cdn','dl-4','dl-2','dl-cdn'):
        try:
            with urllib.request.urlopen(f'https://{host}.alpinelinux.org/alpine/v3.21/main/{arch}/{name}', timeout=45) as r: data=r.read()
            if not data.startswith(b'\x1f\x8b'): raise ValueError(name)
            p.write_bytes(data)
            return p
        except Exception as e: error=e
    raise error

with tarfile.open(fetch('APKINDEX.tar.gz'),ignore_zeros=True) as z:
    index=z.extractfile('APKINDEX').read().decode()
catalog={}
for row in index.strip().split('\n\n'):
    t=dict(line.split(':',1) for line in row.splitlines() if ':' in line)
    for so in t.get('p','').split(): catalog.setdefault(so.split('=')[0],t)
    catalog[t['P']]=t

def download(t):
    p=fetch(t['P']+'-'+t['V']+'.apk')
    buf=p.read_bytes()
    dec=zlib.decompressobj(31); dec.decompress(buf); buf=dec.unused_data
    dec=zlib.decompressobj(31); meta=dec.decompress(buf)
    if t['C']!='Q1'+base64.b64encode(hashlib.sha1(buf[:len(buf)-len(dec.unused_data)]).digest()).decode() or hashlib.sha256(dec.unused_data).hexdigest().encode() not in meta:
        raise ValueError('Checksum mismatch: '+p.name)
    return p

queue='linux-virt busybox sfdisk blkid dosfstools ntfs-3g ntfs-3g-progs e2fsprogs e2fsprogs-extra fuse3'.split()
packages={}
while queue:
    name=re.split('[=<>~]',queue.pop())[0]
    if name not in catalog:
        print('missing', name,flush=True); continue
    t=catalog[name]
    if t['P'] in packages: continue
    packages[t['P']]=t
    if t['P']!='linux-virt': queue+=t.get('D','').split()
print(list(packages),flush=True)
with concurrent.futures.ThreadPoolExecutor(10) as pool:
    paths=list(pool.map(download,packages.values()))

go = build / 'go/bin/go.exe'
subprocess.run([go if go.exists() else 'go','build','-trimpath','-ldflags=-s -w','-o',cache/'worker',here/'worker.go'],
               env=dict(os.environ,GOARCH='arm64' if arch=='aarch64' else 'amd64',GOOS='linux',CGO_ENABLED='0'),check=True)
entries={}
def put(name, mode, data=b''):
    if '/' in name: put(name.rsplit('/',1)[0],0o40755)
    entries[name]=(mode,data)
for d in 'bin dev sys proc tmp mnt etc sbin usr/bin usr/sbin root run'.split():put(d,0o40755)
modules='scsi_common scsi_mod sd_mod virtio_scsi crc32c_generic crc16 mbcache jbd2 ext4 nls_cp437 nls_iso8859-1 nls_utf8 fat vfat ntfs3'.split()
for p in paths:
    with tarfile.open(p,ignore_zeros=True) as z:
        for item in z:
            name=item.name
            if name=='boot/vmlinuz-virt':
                kernel=z.extractfile(item).read()
                if arch=='aarch64' and kernel[56:60]!=b'ARMd':
                    kernel=zlib.decompress(kernel[kernel.index(b'\x1f\x8b\x08'):],31)
                    assert kernel[56:60]==b'ARMd'
                (out/'linux').write_bytes(kernel)
                continue
            if name.startswith('lib/modules/'):
                leaf=name.split('/')[-1].split('.')[0]
                if leaf in modules and name.endswith('.ko.gz'):put('mod/'+leaf,0o100644,gzip.decompress(z.extractfile(item).read()))
                continue
            if not name.startswith(('lib/','usr/lib/','bin/','sbin/','usr/sbin/','usr/bin/','etc/')):continue
            if item.issym():put(name,0o120777,item.linkname.encode())
            elif item.isfile() or item.islnk():put(name,stat.S_IFREG|item.mode,z.extractfile(item).read())
put('bin/sh',0o120777,b'busybox')
put('worker',0o100755,(cache/'worker').read_bytes())
put('init',0o100755,('''#!/bin/sh
/bin/busybox --install -s
export PATH=/sbin:/usr/sbin:/bin:/usr/bin HOME=/root
mount -t proc proc /proc
mount -t sysfs sysfs /sys
mount -t devtmpfs devtmpfs /dev
for mod in '''+' '.join(modules)+'''; do [ ! -f /mod/$mod ] || insmod /mod/$mod; done
/worker
sync
poweroff -f
''').encode())
put('TRAILER!!!',0)
buf=bytearray()
for i,(name,(mode,data)) in enumerate(entries.items()):
    raw=name.encode()+b'\0'
    buf.extend(('070701'+''.join('%08x'%x for x in [i+1,mode,0,0,1,0,len(data),0,0,0,0,len(raw),0])).encode()+raw)
    buf.extend(bytes(-len(buf)%4));buf.extend(data);buf.extend(bytes(-len(buf)%4))
(out/'initrd').write_bytes(gzip.compress(buf,compresslevel=3,mtime=0))
(out/'packages.txt').write_text(f'Alpine Linux v3.21 {arch} · https://gitlab.alpinelinux.org/alpine/aports/-/tree/3.21-stable/main\n'+
    ''.join(f"{p['P']} {p['V']} {p['L']} {p['U']}\nSHA256 {hashlib.sha256(file.read_bytes()).hexdigest()}\n"
            f"https://gitlab.alpinelinux.org/alpine/aports/-/tree/{p.get('c','3.21-stable')}/main/{p.get('o',p['P'])}\n"
            for p,file in zip(packages.values(),paths)),encoding='utf8')
