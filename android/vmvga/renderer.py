"""Replace Windows HWND and Direct3D loader in the Android QEMU staging tree."""
from pathlib import Path
import sys,shutil,subprocess
root=Path(sys.argv[1]).resolve()
src=root.parent/'aero-build/vmvga/hw/display'
out=root/'qemu/hw/display'
header='include/vmware_vga_dxvk_wsi.h'
shutil.copyfile(src/header,out/header)
shutil.copyfile(Path(__file__).with_name('wsi.c'),out/'vmware_vga_dxvk_wsi.c')
file='vmware_vga_dxvk.c'
s=(src/file).read_text('utf8').replace('libdxvk_d3d9.so.0','libdxvk_d3d9.so')
s=s.replace('libdxvk_d3d11.so.0','libdxvk_d3d11.so')
def cut(start,end,body=''):
    global s
    i=s.index(start);s=s[:i]+body+s[s.index(end,i):]
# Android's native Vulkan loader and DXVK handle feature negotiation. No SDL window.
cut('static bool vmsvga3d_dxvk_load_symbol(', 'static bool vmsvga3d_dxvk_create_device(')
cut('    char *saved_config_file = NULL;', '    width = width != 0')
cut('    if (!vmsvga3d_dxvk_validate_environment(errp))','    dxvk->wsi = vmsvga3d_dxvk_wsi_create','    g_mutex_lock(&vmsvga3d_dxvk_init_lock);\n')
cut('    vmsvga3d_dxvk_restore_wsi_environment(', '    g_mutex_unlock(&vmsvga3d_dxvk_init_lock);')
cut('    vmsvga3d_dxvk_restore_wsi_environment(', '    g_mutex_unlock(&vmsvga3d_dxvk_init_lock);')
s=s.replace('fail_unlocked:\n','')
for query in ('SRGBWRITE','POSTPIXELSHADER_BLENDING'):
    usage='VMSVGA3D_DXVK_D3DUSAGE_QUERY_'+query
    s=s.replace('dxvk, format, '+usage+',','dxvk, format, VMSVGA3D_DXVK_D3DUSAGE_RENDERTARGET | '+usage+',')
(out/file).write_text(s,encoding='utf8')
vga=out/'vmware_vga.c'
vga.write_text(vga.read_text('utf8').replace('the Windows graphics driver','Android Vulkan support'),encoding='utf8')
subprocess.run([sys.executable,Path(__file__).resolve().parents[2]/'scripts/prepare-sanakagl.py',root/'qemu','android'],check=True)
