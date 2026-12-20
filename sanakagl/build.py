"""Build the private VMVGA backend with MinGW x64 or the Android NDK."""
import hashlib, os, shutil, subprocess, sys, urllib.request, zipfile
from pathlib import Path

here = Path(__file__).resolve().parent
platform, work, out = sys.argv[1:]
work, out = Path(work).resolve(), Path(out).resolve()
work.mkdir(parents=True, exist_ok=True)
out.mkdir(parents=True, exist_ok=True)
revision = 'd4b40d87737d770fd62f256f9e718a65d223504f'
archive = work / 'mojo-pinned.zip'
if not archive.exists():
    urllib.request.urlretrieve('https://codeload.github.com/icculus/mojoshader/zip/' + revision, archive)
if hashlib.sha256(archive.read_bytes()).hexdigest() != '6d59d3b829c527bfaf567558b40244024365a0d0727a7541cee41891cfe8fdd6':
    raise RuntimeError('MojoShader archive checksum mismatch')
mojo = work / ('mojoshader-' + revision)
with zipfile.ZipFile(archive) as z:
    z.extractall(work)
# D3D9 samples integer pixel centers. After vpFlip, both axes grow in the
# direction of increasing texture coordinates, including on offscreen FBOs.
profile = mojo/'profiles/mojoshader_profile_glsl.c'
text = profile.read_text('utf8').replace('uniform float vpFlip;',
    'uniform float vpFlip; uniform vec2 sanakaPixel;').replace(
    'gl_Position.y = gl_Position.y * vpFlip;',
    'gl_Position.y = gl_Position.y * vpFlip; gl_Position.xy += sanakaPixel * gl_Position.w;')
profile.write_text('// Modified by Sanaka for D3D9 pixel centers.\n' + text, encoding='utf8')
licenses = out/'licenses'
licenses.mkdir(exist_ok=True)
shutil.copyfile(mojo/'LICENSE.txt',licenses/'MojoShader.txt')
flags = ['-O2','-I'+str(mojo), '-DMOJOSHADER_NO_VERSION_INCLUDE',
         '-DMOJOSHADER_FLIP_RENDERTARGET','-DMOJOSHADER_DEPTH_CLIPPING']
flags += ['-DSUPPORT_PROFILE_'+p+'=0' for p in 'BYTECODE D3D HLSL ARB1 ARB1_NV METAL SPIRV GLSPIRV'.split()]
if platform == 'android':
    cc, cxx = 'clang', 'clang++'
    flags += ['--target=aarch64-linux-android30', '-fPIC', '-fvisibility=hidden']
    libs = ['-lEGL','-lGLESv3','-ldl','-Wl,-z,max-page-size=16384,-soname,libsanakagl.so','-static-libstdc++']
    target = 'libsanakagl.so'
elif platform == 'windows':
    cc, cxx = 'gcc', 'g++'
    flags += ['-Wno-attributes']
    libs = ['-lepoxy','-lopengl32','-lgdi32','-luser32','-static-libgcc','-static-libstdc++']
    target = 'sanakagl.dll'
    prefix = Path(shutil.which(cc)).parent.parent
    shutil.copyfile(prefix/'bin/libepoxy-0.dll', out/'libepoxy-0.dll')
    shutil.copyfile(prefix/'share/licenses/libepoxy/COPYING',licenses/'epoxy.txt')
else:
    raise ValueError(platform)
objects = []
for src in ['mojoshader.c','mojoshader_common.c','mojoshader_opengl.c',
            'profiles/mojoshader_profile_common.c','profiles/mojoshader_profile_glsl.c']:
    obj = work/(platform+'-'+Path(src).stem+'.o')
    objects.append(obj)
    if not obj.exists() or obj.stat().st_mtime < Path(__file__).stat().st_mtime:
        subprocess.run([cc,*flags,'-c',mojo/src,'-o',obj],check=True)
subprocess.run([cxx,*flags,'-std=c++17','-Wall','-shared','-Wl,--no-undefined','-s',
                here/'renderer.cpp',*objects,*libs,'-o',out/target],check=True)
probe = 'sanaka-renderer-probe.exe' if platform == 'windows' else 'libsanaka-renderer-probe.so'
probe_flags = (['-static','-luser32'] if platform == 'windows' else
               ['-fPIE','-pie','-static-libstdc++','-ldl','-Wl,-z,max-page-size=16384'])
subprocess.run([cxx,*flags,'-std=c++17','-Wall','-s',here/'renderer-probe.cpp',
                *probe_flags,'-o',out/probe],check=True)
