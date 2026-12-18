"""Prepare a separate Windows-only QEMU source tree. See build-vmvga-windows.sh."""
import shutil
import subprocess
import sys
from pathlib import Path

root = Path(sys.argv[1]).resolve()
src = root / 'qemu-src'
display = src / 'hw/display'
donor = root / 'y2k/hw/display'
shutil.copytree(root / 'vmvga/hw', src / 'hw', dirs_exist_ok=True)
subprocess.run(['git', 'apply', str(next((root / 'vgpu/patches/vmvga').glob('0011-*.patch')))], cwd=src, check=True)

def replace(text, old, new):
    if text.count(old) != 1:
        raise ValueError('Unexpected source near ' + old[:60])
    return text.replace(old, new)

def splice(text, start, end, block):
    left = text.index(start)
    return text[:left] + block + text[text.index(end, left):]

def write(file, text):
    file.write_text(text, encoding='utf-8', newline='\n')

# Use the Windows HWND implementation from Y2KBox, retaining VMVGA's scanout.
for f in ['vmware_vga_dxvk_wsi.c', 'include/vmware_vga_dxvk_wsi.h']:
    shutil.copyfile(donor / f, display / f)
file = display / 'vmware_vga_dxvk.c'
s = file.read_text(encoding='utf-8')
y = (donor / file.name).read_text(encoding='utf-8')
s = s.replace('#if defined(CONFIG_LINUX) && defined(__ELF__)', '#if defined(CONFIG_WIN32) && defined(_WIN64)')
s = splice(s, '#include <dlfcn.h>', '#define VMSVGA3D_DXVK_VULKAN_SONAME', '''#define VMSVGA3D_DXVK_D3D9_SONAME "d3d9.dll"
#define VMSVGA3D_DXVK_D3D11_SONAME "d3d11.dll"
''')
start = 'static void *vmsvga3d_dxvk_open_library('
end = 'static bool vmsvga3d_dxvk_create_d3d11('
loader = y[y.index(start):y.index(end, y.index(start))]
loader = splice(loader, '#if defined(CONFIG_LINUX)', '    HMODULE mod =', '')
loader = splice(loader, '#else', 'static void *vmsvga3d_dxvk_get_symbol', '}\n\n')
loader = splice(loader, '#if defined(CONFIG_LINUX)', '    FARPROC proc =', '')
loader = splice(loader, '#else', 'static void vmsvga3d_dxvk_close_library', '}\n\n')
loader = loader[:loader.index('#if defined(CONFIG_LINUX)')] + '    FreeLibrary((HMODULE)library);\n}\n\n'
loader = loader.replace('LoadLibraryA(soname)', 'LoadLibraryExA(soname, NULL, LOAD_LIBRARY_SEARCH_SYSTEM32)')
s = replace(s, end, loader + end)
for target, failure in [('d3d9', 'goto fail;'), ('d3d11', 'return false;')]:
    marker = 'dxvk->' + target + '_library ='
    s = splice(s, marker, failure, marker + ' vmsvga3d_dxvk_open_library(VMSVGA3D_DXVK_' + target.upper() + '_SONAME, errp);\n    if (!dxvk->' + target + '_library) {\n        ')
s = splice(s, 'static bool vmsvga3d_dxvk_load_symbol(', 'static bool vmsvga3d_dxvk_create_device(', '')
s = splice(s, '    char *saved_config_file = NULL;', '    width = width != 0', '')
s = splice(s, '    if (!vmsvga3d_dxvk_validate_environment(errp))', '    dxvk->wsi = vmsvga3d_dxvk_wsi_create', '    g_mutex_lock(&vmsvga3d_dxvk_init_lock);\n')
for _ in range(2):
    s = splice(s, '    vmsvga3d_dxvk_restore_wsi_environment(', '    g_mutex_unlock(&vmsvga3d_dxvk_init_lock);', '')
s = s.replace('fail_unlocked:\n', '').replace('dlsym(', 'vmsvga3d_dxvk_get_symbol(').replace('dlclose(', 'vmsvga3d_dxvk_close_library(')
# Native D3D9 needs the render-target usage when querying surface blending
# and sRGB writes. Without it WinSAT and DWM reject the adapter on Windows 7.
for query in ('SRGBWRITE', 'POSTPIXELSHADER_BLENDING'):
    usage = 'VMSVGA3D_DXVK_D3DUSAGE_QUERY_' + query
    s = replace(s, 'dxvk, format, ' + usage + ',',
                'dxvk, format, VMSVGA3D_DXVK_D3DUSAGE_RENDERTARGET |\n                ' + usage + ',')
write(file, s)

# Never leave a requested 3D guest running with a silently downgraded GPU.
file = display / 'vmware_vga.c'
realize = '    vmsvga3d_renderer_realize(&s->chip);'
write(file, replace(file.read_text(encoding='utf-8'), realize, realize + '''
    if (s->chip.enable_3d && !s->chip.svga3d_capable) {
        error_setg(errp, "VMware SVGA 3D could not initialize Direct3D. "
                         "Check the Windows graphics driver or select Standard VGA.");
        return;
    }'''))

# VMware's Win7 user-mode display driver queries the emulated VMware port.
# Limit the TCG exception to VMPort's actual command port and magic value.
for name, old, new in [
    ('hw/i386/vmport.c', '    port_state = s;', '    port_state = s;\n    vmport_tcg_enabled = true;'),
    ('system/globals.c', 'int autostart = 1;', 'bool vmport_tcg_enabled;\nint autostart = 1;'),
    ('target/i386/tcg/system/seg_helper.c', '    /* TSS must be a valid 32 bit one */', '''    if (vmport_tcg_enabled && addr == 0x5658 && size == 4 &&
        (uint32_t)env->regs[R_EAX] == 0x564d5868) {
        return;
    }
    /* TSS must be a valid 32 bit one */'''),
]:
    p = src / name
    text = p.read_text(encoding='utf-8')
    declaration = 'extern bool vmport_tcg_enabled;\n'
    text = text.replace('    ' + declaration, '')
    if name != 'system/globals.c' and declaration not in text:
        marker = 'static void vmport_realizefn(' if name == 'hw/i386/vmport.c' else '/* check if Port I/O is allowed in TSS */'
        text = replace(text, marker, declaration + '\n' + marker)
    if new not in text:
        text = replace(text, old, new)
    if text != p.read_text(encoding='utf-8'):
        write(p, text)
