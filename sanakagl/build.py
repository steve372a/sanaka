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
# oFog is a scalar raster output on shader models 1 and 2. GLES has no
# gl_FogFragCoord. Use the scalar varying path even on ES in that case.
fog = 'if (support_glsles(ctx))\n                        break; // GLSL ES does not have gl_FogFragCoord'
if text.count(fog) != 1:
    raise RuntimeError('Unexpected MojoShader fog mapping')
text = text.replace(fog, fog.replace('support_glsles(ctx)', 'support_glsles(ctx) && shader_version_atleast(ctx, 3, 0)'))
# Old shader pairs can sample COLOR0 even if the VS only writes position
# and texture coordinates. Supply neutral diffuse for that legacy case.
entry = 'void emit_GLSL_finalize(Context *ctx)\n{'
if text.count(entry) != 1:
    raise RuntimeError('Unexpected MojoShader finalize function')
text = text.replace(entry, entry + '''
    if (shader_is_vertex(ctx) && !shader_version_atleast(ctx, 3, 0) &&
        !reglist_find(&ctx->attributes, REG_TYPE_ATTROUT, 0)) {
        if (support_glsles(ctx)) {
            push_output(ctx, &ctx->globals);
            output_line(ctx, "%s highp vec4 io_10_0;", support_glsles3(ctx) ? "out" : "varying");
            pop_output(ctx);
        }
        push_output(ctx, &ctx->mainline_intro);
        output_line(ctx, "%s = vec4(1.0);", support_glsles(ctx) ? "io_10_0" : "gl_FrontColor");
        pop_output(ctx);
    }''')
profile.write_text('// Modified by Sanaka for D3D9 pixel centers and fog.\n' + text, encoding='utf8')
backend = mojo/'mojoshader_opengl.c'
text = backend.read_text('utf8')
# Program handles may be recycled after deletion. Keep locations and last
# viewport on the linked object, with the same lifetime as the vpFlip state.
for anchor, extra in [
    ('GLint vs_flip_loc;', 'GLint pixel_loc; int pixel_w, pixel_h;'),
    ('program->vs_flip_loc = glsl_uniform_loc(program, "vpFlip");',
     '''program->pixel_loc = glsl_uniform_loc(program, "sanakaPixel");
    program->pixel_w = program->pixel_h = 0;'''),
    ('int vposFlip[2];', '''MOJOSHADER_glProgram *p = ctx->bound_program;
    if (p->pixel_loc >= 0 && viewportW > 0 && viewportH > 0 &&
        (p->pixel_w != viewportW || p->pixel_h != viewportH)) {
        ctx->glUniform2f(p->pixel_loc, 1.0f / viewportW, 1.0f / viewportH);
        p->pixel_w = viewportW;
        p->pixel_h = viewportH;
    }''')]:
    if text.count(anchor) != 1:
        raise RuntimeError('Unexpected MojoShader viewport code')
    text = text.replace(anchor, anchor + '\n    ' + extra)
backend.write_text('// Modified by Sanaka for D3D9 pixel centers.\n' + text, encoding='utf8')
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
