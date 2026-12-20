"""Re-link all Android system targets with the mobile scheduler and PCM sink.

Reuse the exact target options from Meson and the two PGO link manifests.
Keep the shared source checkout and qemu-img untouched.
"""
from pathlib import Path
import os, re, subprocess
import hashlib, urllib.request, zipfile, shutil

here = Path(__file__).resolve().parent
arm = Path(os.environ.get('SANAKA_BUILD_DIR',here.parents[1]/'release'))/'android3d'
build = arm/'build-multi'
out = build/'sanaka-mobile'
out.mkdir(exist_ok=True)
ndk = arm/'android-ndk-r28c/toolchains/llvm/prebuilt/windows-x86_64/bin'
ninja = arm.parent/'aero-build/msys64/ucrt64/bin/ninja.exe'
def stage(name, source, edits):
    body = source.read_text('utf8')
    for match, replacement in edits:
        if body.count(match)!=1:
            raise ValueError('Unexpected QEMU source: '+match)
        body = body.replace(match, replacement)
    (out/name).write_text(body,encoding='utf8')

stage('main.c',arm/'qemu/system/main.c',[
    ('int main(int argc, char **argv)', '#include "sanaka-cores.h"\nint main(int argc, char **argv)'),
    ('    qemu_init(argc, argv);','    sn_core_start();\n    qemu_init(argc, argv);')])
stage('tcg.c',arm/'tcg/arm64/arm-src/accel/tcg/tcg-accel-ops.c',[
    ('    static cpu_set_t io_allowed;', '''    static __thread int managed = -1;
    if (managed < 0) managed = getenv("SANAKA_CORE_SOCKET") != NULL;
    if (managed) return;
    static cpu_set_t io_allowed;''')])
stage('wav.c',arm/'qemu/audio/wavaudio.c',[
    ('    FILE *f;', '    FILE *f;\n    bool pipe_sink;'),
    ('    wav->f = fopen(wav_path, "wb");','''    if (!strcmp(wav_path, "audio.pipe")) {
        /* Never wait for the Android reader while holding the BQL. Opening
         * both ends also prevents SIGPIPE if the player is torn down. */
        int fd = open(wav_path, O_RDWR | O_NONBLOCK | O_CLOEXEC);
        struct stat st;
        if (fd < 0) return -1;
        if (fstat(fd, &st) || !S_ISFIFO(st.st_mode) ||
            write(fd, hdr, sizeof(hdr)) != sizeof(hdr)) {
            close(fd);
            return -1;
        }
        wav->f = fdopen(fd, "wb");
        if (!wav->f) { close(fd); return -1; }
        wav->pipe_sink = true;
        audio_rate_start(&wav->rate);
        return 0;
    }
    wav->f = fopen(wav_path, "wb");'''),
    ('    if (bytes && fwrite', '''    if (wav->pipe_sink) {
        /* Writes up to PIPE_BUF are atomic. Drop late complete PCM frames. */
        for (size_t off = 0; off < bytes; ) {
            size_t chunk = MIN((size_t)bytes - off, (size_t)PIPE_BUF);
            if (write(fileno(wav->f), (char *)buf + off, chunk) != chunk) break;
            off += chunk;
        }
        return bytes;
    }
    if (bytes && fwrite'''),
    ('    le_store (rlen,', '    if (wav->pipe_sink) goto doclose;\n    le_store (rlen,')])

def manifest(path):
    lines=path.read_text('utf8').splitlines()
    return {line.split()[1][:-1]:(line,lines[i+1] if ': c_COMPILER ' not in line else lines[i+3])
            for i,line in enumerate(lines) if line.startswith('build ') and ': ' in line and i+3<len(lines)}
base=manifest(build/'build.ninja')
opt=manifest(arm/'tcg/arm64/experiment.ninja')
rules=['rule cc',' command = clang --target=aarch64-linux-android30 $args -c $in -o $out',
       'rule link',' command = clang --target=aarch64-linux-android30 @$out.rsp',
       ' rspfile = $out.rsp',' rspfile_content = -o $out $in $args']
arches=('i386','x86_64','arm','aarch64','ppc','ppc64','riscv64')
# Android only grants access to individual UsbManager descriptors. Never scan usbfs.
usb=arm/'libusb-1.0.29'
if not usb.exists():
    data=urllib.request.urlopen('https://codeload.github.com/libusb/libusb/zip/refs/tags/v1.0.29',timeout=120).read()
    if hashlib.sha256(data).hexdigest()!='f3d18a4f0c617bd3da0b9a4f70db0397744e0c15c05b709b4de40bef5d57d4b2':
        raise ValueError('Unexpected libusb source')
    import io
    with zipfile.ZipFile(io.BytesIO(data)) as archive: archive.extractall(arm)
shutil.copyfile(usb/'COPYING',arm/'libusb-LICENSE')
stage('host.c',arm/'qemu/hw/usb/host-libusb.c',[
    ('rc = libusb_init(&ctx);','struct libusb_init_option option = { .option = LIBUSB_OPTION_NO_DEVICE_DISCOVERY };\n    rc = libusb_init_context(&ctx, &option, 1);'),
    ('close(s->hostfd);','qemu_close(s->hostfd);'),
    ('error_setg(errp, "failed to open host usb device %s", s->hostdevice);',
     'qemu_close(fd);\n            s->hostfd = -1;\n            error_setg(errp, "failed to open host usb device %s", s->hostdevice);')])
usb_objects=['sanaka-mobile/host.o']
usb_args=base['libsystem.a.p/hw_usb_dev-storage.c.o'][1].split(' = ',1)[1]
rules.extend(['build sanaka-mobile/host.o: cc sanaka-mobile/host.c',
              f' args = {usb_args} -I../libusb-1.0.29/libusb -iquote ../qemu/hw/usb'])
for unit in 'core descriptor hotplug io sync strerror os/linux_usbfs os/events_posix os/threads_posix os/linux_netlink'.split():
    target='sanaka-mobile/usb-'+Path(unit).name+'.o'
    usb_objects.append(target)
    rules.extend([f'build {target}: cc ../libusb-1.0.29/libusb/{unit}.c',
                  ' args = -O2 -fPIC -pthread -I../libusb-1.0.29/android -I../libusb-1.0.29/libusb -I../libusb-1.0.29/libusb/os'])
compiled={}
for arch in arches:
    pgo=arch in ('i386','x86_64')
    if pgo:
        lines=(arm/'tcg/arm64/experiment.ninja').read_text().splitlines()
        i=next(i for i,line in enumerate(lines) if line.startswith('build ../tcg/arm64/'+arch+': link '))
        line,link=lines[i:i+2]
    else:
        line,link=base['qemu-system-'+arch]
    objects=line.split(': ',1)[1].split(' |')[0].split()[1:]
    objects.extend(usb_objects)
    edits={'qemu-system-'+arch+'.p/system_main.c.o':('main.c','../qemu/system'),
           'libqemuaudio.a.p/audio_wavaudio.c.o':('wav.c','../qemu/audio')}
    if pgo: edits['../tcg/arm64/libsystem.a.p_accel_tcg_tcg-accel-ops.c.o']=('tcg.c','../tcg/arm64/arm-src/accel/tcg')
    for obj,(src,includes) in edits.items():
        if obj not in compiled:
            target='sanaka-mobile/'+(arch if src=='main.c' else '')+src+'.o'
            args=(opt if src=='tcg.c' else base)[obj][1].split(' = ',1)[1]
            rules.extend([f'build {target}: cc sanaka-mobile/{src}',f' args = {args} -iquote {includes} -iquote "{here.as_posix()}"'])
            compiled[obj]=target
        objects[objects.index(obj)]=compiled[obj]
    flags=re.sub(r'"-Wl,-rpath,[^"]+"','',link.split(' = ',1)[1])
    rules.extend([f'build sanaka-mobile/{arch}: link '+ ' '.join(objects),' args = '+flags])
(out/'mobile.ninja').write_text('\n'.join(rules)+'\n','utf8')
subprocess.run([ninja,'-j6','-f','sanaka-mobile/mobile.ninja'],cwd=build,check=True,
    env=dict(os.environ,PATH=str(ndk)+os.pathsep+os.environ['PATH']))
for arch in arches:
    subprocess.run([ndk/'llvm-strip.exe','-o',arm/f'libqemu-system-{arch}.so',out/arch],check=True)
