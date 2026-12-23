"""Build DXVK Native for offscreen D3D9 and D3D11 on arm64 Android."""
from pathlib import Path
import bc
import re,sys,shutil,subprocess,os
here=Path(__file__).resolve().parent
root=Path(sys.argv[1]).resolve()
ndk=root/'android-ndk-r28c'
os.environ['PATH']=str(ndk/'toolchains/llvm/prebuilt/windows-x86_64/bin')+os.pathsep+os.environ['PATH']
orig=root/'dxvk-native-native-1.9.2b'
out=root/'dx'
if not out.exists():shutil.copytree(orig,out)
os.chdir(out)
def put(f,s):
    p=Path(f)
    if not p.exists() or p.read_text('utf8')!=s:p.write_text(s,encoding='utf8',newline='\n')
def change(f,fn):put(f,fn((orig/f).read_text('utf8')))
change('src/util/util_bit.h',lambda s:s.replace('#include <x86intrin.h>','#include <cstring>').replace('#if defined(__GNUC__) || defined(__clang__) || defined(_MSC_VER)\n    auto ai','#if 0\n    auto ai').replace('#elif defined(__BMI__)','#elif defined(__aarch64__)\n    return n ? __builtin_ctz(n) : 32;\n    #elif defined(__BMI__)'))
change('src/util/util_vector.h',lambda s:re.sub(r'__m128 value.*?_mm_store_ps\(result.data, value\);','for(int i=0;i<4;i++)result.data[i]=__builtin_isnan(a.data[i])?0:a.data[i];',s,flags=re.S))
change('src/util/sync/sync_spinlock.h',lambda s:s.replace('_mm_pause();','asm volatile("yield");'))
change('src/d3d9/d3d9_options.cpp',lambda s:re.sub('this->deferSurfaceCreation.*?;','this->deferSurfaceCreation = true;',s))
change('src/dxvk/platform/dxvk_sdl2_exts.cpp',lambda s:re.sub('SDL_Window.*?return names;', 'DxvkNameSet names; names.add("VK_KHR_surface"); return names;',re.sub('#include <SDL2/.*','',s),flags=re.S))
bc.formats(change)
put('sanaka_bc.h',(here/'bc.h').read_text('utf8'))
def mobile_device(s):
    s = bc.device(re.sub(r'enabled.core.features.(fillModeNonSolid|shaderClipDistance|shaderCullDistance|textureCompressionBC|multiViewport) = VK_TRUE;',r'enabled.core.features.\1 = supported.core.features.\1;',s))
    from simd import once
    # SVGA starts and ends a scene for each draw. Record chunks concurrently
    # without forcing a tile-store for every small scene. Explicit syncs,
    # locks, queries and presents still use DXVK's original fences.
    s = once(s, '    FlushImplicit(true);', '''    static thread_local unsigned sceneCount;
    if (!(++sceneCount & 127u)) FlushImplicit(true);''')
    key = '  void D3D9DeviceEx::PrepareDraw(D3DPRIMITIVETYPE PrimitiveType) {'
    s = once(s, key, key + '''
    static thread_local unsigned batch;
    if (!(++batch & 15u)) FlushCsChunk();''')
    # Submit the bounce copy before QEMU immediately locks it for scanout.
    key = '    dstTexInfo->SetWrittenByGPU(dst->GetSubresource(), true);'
    return once(s, key, key + '\n    Flush();')

change('src/d3d9/d3d9_device.cpp',mobile_device)
def mobile_memory(s):
    # Each flag/priority pair has a separate pool. On phones these pools
    # share RAM with the guest, and DXVK 1.9 keeps chunks until device teardown.
    start = s.index('    // Default to a chunk size of 128 MiB')
    end = s.index('    // Reduce the chunk size', start)
    return s[:start] + '    VkDeviceSize chunkSize = 16 << 20;\n\n' + s[end:]

change('src/dxvk/dxvk_memory.cpp', mobile_memory)
for shader in ['src/dxso/dxso_compiler.cpp','src/d3d9/d3d9_fixed_function.cpp']:
    change(shader,lambda s:s.replace('m_module.enableCapability(spv::CapabilityClipDistance);','').replace('emitVsClipping(vtx);', '(void)0;').replace('this->emitVsClipping();','(void)0;'))
change('src/d3d9/d3d9_adapter.cpp',lambda s:bc.adapter(s).replace('MaxUserClipPlanes         = MaxClipPlanes;', 'MaxUserClipPlanes         = 0;'))
change('src/d3d9/d3d9_main.cpp',lambda s:s.replace('dxvk::CreateD3D9(false, &pDirect3D);','try { dxvk::CreateD3D9(false, &pDirect3D); } catch (...) { return nullptr; }'))
put('src/wsi/offscreen.cpp',(here/'offscreen.cpp').read_text('utf8'))
put('version.h','#define DXVK_VERSION "1.9.2b-sanaka"\n')
files=['src/wsi/offscreen.cpp']
change('src/dxgi/dxgi_main.cpp',lambda s:s.replace('Logger Logger::s_instance("dxgi.log");',''))
experimental = os.environ.get('SANAKA_EXPERIMENTAL_D3D11') == '1'
parts = ['util','spirv','dxso','dxvk','d3d9','vulkan']
if experimental:
    parts.extend(['dxbc','dxgi','d3d11'])
for part in parts:
    folder=Path('src')/part
    for path in re.findall(r"'([^']+\.(?:cpp|c|comp|frag|vert|geom))'",(folder/'meson.build').read_text()):
        if re.search(r'win32|util_gdi|openvr|openxr|d3d11_gdi|^\.\./dxgi/',path):continue
        source=Path(os.path.normpath(folder/path))
        if source.suffix in ('.cpp','.c'):files.append(source.as_posix());continue
        if not Path(source.stem+'.h').exists():
            text=subprocess.check_output([ndk/'shader-tools/windows-x86_64/glslc.exe','-mfmt=num',source,'-o','-']).decode()
            put(source.stem+'.h','const uint32_t '+source.stem+'[]={'+text+'};\n')
flags='--target=aarch64-linux-android30 -fPIC -O1 -w -DNOMINMAX -DDXVK_NATIVE -DDXVK_WSI_SDL2 -DDXVK_PLATFORM_LINUX -I. -Iinclude -Iinclude/native -Iinclude/native/windows -Iinclude/native/directx'
ninja=r'''rule cc
  command = $compiler $flags $extra -MD -MF $out.d -c $in -o $out
  depfile = $out.d
  deps = gcc
rule link
  command = clang++ --target=aarch64-linux-android30 -shared -Wl,--no-undefined,-z,max-page-size=16384,-soname,libdxvk_d3d9.so -s -o $out $in -lvulkan -ldl -llog
'''
objs=[]
for file in files:
    obj=file+'.o';objs.append(obj)
    compiler='clang++ -std=c++17' if file.endswith('cpp') else 'clang'
    hot = re.fullmatch(r'src/(d3d9/d3d9_(device|common_texture|common_buffer|texture|surface|vertex_declaration|stateblock)|dxvk/dxvk_(context|cs|cmdlist|barrier|device|graphics|pipemanager|queue|buffer|memory|submission))\.cpp',file)
    unit_flags = flags.replace(' -O1 ', ' -O3 ') if hot else flags
    ninja+=f'build {obj}: cc {file}\n  compiler = {compiler}\n  flags = {unit_flags}\n  extra = -Isrc/util\n'
is11=lambda f:f.startswith(('src/dxbc/','src/dxgi/','src/d3d11/','src/d3d10/'))
ninja+='build libdxvk_d3d9.so: link '+' '.join(f for f in objs if not is11(f))+'\n'
ninja+='''rule link11
  command = clang++ --target=aarch64-linux-android30 -shared -Wl,--no-undefined,-z,max-page-size=16384,-soname,libdxvk_d3d11.so -s -o $out $in -lvulkan -ldl -llog
'''
if experimental:
    ninja+='build libdxvk_d3d11.so: link11 '+' '.join(f for f in objs if not f.startswith(('src/d3d9/','src/dxso/')))+'\n'
put('pixel-check.cpp',(here/'pixel-check.cpp').read_text('utf8'))
ninja+='''rule probe
  command = clang++ --target=aarch64-linux-android30 -std=c++17 -O1 -w -DNOMINMAX -DDXVK_NATIVE -DDXVK_WSI_SDL2 -DDXVK_PLATFORM_LINUX -Iinclude -Iinclude/native -Iinclude/native/windows -Iinclude/native/directx pixel-check.cpp -L. -ldxvk_d3d9 -lvulkan -Wl,-z,max-page-size=16384 -s -o $out
build libsanaka-gpu-check.so: probe pixel-check.cpp libdxvk_d3d9.so
'''
put('build.ninja',ninja)
sys.exit(subprocess.call([root.parent/'aero-build/msys64/ucrt64/bin/ninja.exe','-k4','-j'+os.environ.get('JOBS','3')]))
