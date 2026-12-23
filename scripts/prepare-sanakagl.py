"""Install the optional SanakaGL renderer in either prepared VMVGA tree."""
import sys
from pathlib import Path

directory = Path(sys.argv[1]) / 'hw/display'
windows = sys.argv[2] == 'windows'

def patch(file, edits):
    path = directory / file
    original = text = path.read_text('utf8')
    for before, after in edits:
        if after in text:
            continue
        if text.count(before) != 1:
            raise ValueError(f'Unexpected VMVGA source in {file}: {before}')
        text = text.replace(before, after)
    if text != original:
        path.write_text(text, encoding='utf8', newline='\n')

# Never search the guest image directory for a renderer. Keep the standard
# D3D9 ABI for native/DXVK and pass the bytecode length to our private ABI.
select = 'g_strcmp0(g_getenv("SANAKA_RENDERER"), "opengl") == 0'
edits = [
    ('LoadLibraryExA(soname, NULL, LOAD_LIBRARY_SEARCH_SYSTEM32)',
     'LoadLibraryExA(soname, NULL, strcmp(soname, "sanakagl.dll") == 0 ? '\
     'LOAD_LIBRARY_SEARCH_APPLICATION_DIR | LOAD_LIBRARY_SEARCH_SYSTEM32 : LOAD_LIBRARY_SEARCH_SYSTEM32)'),
    ('vmsvga3d_dxvk_open_library(VMSVGA3D_DXVK_D3D9_SONAME, errp)',
     f'vmsvga3d_dxvk_open_library({select} ? "sanakagl.dll" : VMSVGA3D_DXVK_D3D9_SONAME, errp)'),
] if windows else [
    ('dlopen(VMSVGA3D_DXVK_D3D9_SONAME,', f'dlopen({select} ? "libsanakagl.so" : VMSVGA3D_DXVK_D3D9_SONAME,')
]
# Legacy draw commands still use the selected D3D9 backend. DX commands have
# a separate device (system D3D11 on Windows, DXVK Native on Android).
signature11 = '''VMSVGA3DDxvk *vmsvga3d_dxvk_create(uint32_t width, uint32_t height,
                                    bool debug, Error **errp)'''
for name in ('include/vmware_vga_dxvk.h', 'vmware_vga_dxvk.c'):
    patch(name, [(signature11, signature11.replace('bool debug', 'bool try_dx, bool debug'))])
old_guard = f'if (!({select}) && vmsvga3d_dxvk_create_d3d11(dxvk, &d3d11_err))'
patch('vmware_vga_dxvk.c', [
    (old_guard, 'if (vmsvga3d_dxvk_create_d3d11(dxvk, &d3d11_err))'),
    ('    {\n        Error *d3d11_err = NULL;', '    if (try_dx) {\n        Error *d3d11_err = NULL;'),
    ('            dxvk->d3d11_ready = true;', '''            dxvk->d3d11_ready = true;
            fprintf(stderr, "Sanaka: D3D11 feature level 11_0 ready.\\n");
        } else if (d3d11_err) {
            fprintf(stderr, "Sanaka: D3D11 unavailable, retaining D3D9 (%s).\\n",
                    error_get_pretty(d3d11_err));''')])
patch('vmware_vga_3d.c', [
    ('s->active_height : 0, s->debug, &local_err);',
     's->active_height : 0, s->vgpu_generation != VMSVGA_VGPU_9, s->debug, &local_err);'),
    ('s->active_height : 0, true,\n                &diagnostic_err);',
     's->active_height : 0, false, true,\n                &diagnostic_err);'),
    ('s->svga3d_dx_capable = vmsvga3d_dxvk_d3d11_ready(s->dxvk);', '''s->svga3d_dx_capable = vmsvga3d_dxvk_d3d11_ready(s->dxvk);
        if (!s->svga3d_dx_capable && (!s->vgpu || !strcmp(s->vgpu, "auto"))) {
            s->vgpu_generation = VMSVGA_VGPU_9;
        }''')])
signature = 'vmsvga3d_dxvk_shader_create(VMSVGA3DDxvk *dxvk, uint32_t stage,\n                                  const uint32_t *bytecode'
bounded = (signature + ')', signature + ', uint32_t size)')
call = 'result = create_shader(dxvk->d3d9_device, bytecode, &shader);'
patch('vmware_vga_dxvk.c', edits + [bounded, (call, '''if (''' + select + ''') {
        int32_t (*compile)(void *, const uint32_t *, void **, uint32_t);
        memcpy(&compile, &create_shader, sizeof(compile));
        result = compile(dxvk->d3d9_device, bytecode, &shader, size);
    } else {
        ''' + call + '''
    }''')])
patch('include/vmware_vga_dxvk.h', [bounded])
# A FIFO pass runs on one thread under the device lock. Let SanakaGL keep
# its context current for this pass only. Older libraries and D3D9/DXVK
# continue to work without the optional callback.
lookup = 'vmsvga3d_dxvk_get_symbol' if windows else 'dlsym'
entry = '    memcpy(&direct3d_create9, &create9_entry, sizeof(direct3d_create9));'
patch('vmware_vga_dxvk.c', [
    ('    void *d3d9_library;', '    void *d3d9_library;\n    void (*sanaka_batch)(void *, int);'),
    (entry, entry + '''
    if (''' + select + ''') {
        void *batch = ''' + lookup + '''(dxvk->d3d9_library, "SanakaGLBatch");
        memcpy(&dxvk->sanaka_batch, &batch, sizeof(dxvk->sanaka_batch));
    }''')])
fifo = '''static void vmsvga_fifo_run(struct vmsvga_state_s *s, bool flush_damage,
                            uint32_t dx_context)
{'''
impl = fifo.replace('fifo_run(', 'fifo_run_commands(')
bh = 'static void vmsvga_fifo_bh(void *opaque)'
patch('vmware_vga.c', [(fifo, impl), (bh, fifo + '''
    VMSVGA3DDxvk *backend = s->dxvk;
    void *device = backend && backend->sanaka_batch ? backend->d3d9_device : NULL;
    if (device) {
        backend->sanaka_batch(device, 1);
    }
    vmsvga_fifo_run_commands(s, flush_damage, dx_context);
    if (device && backend == s->dxvk && backend->d3d9_device == device) {
        backend->sanaka_batch(device, 0);
    }
}

''' + bh)])
patch('vmware_vga_vgpu9.c', [('shader->bytecode);', 'shader->bytecode, shader->bytecode_size);')])

# SanakaGL can directly lock the CPU shadow of a depth surface. VMVGA normally
# requires a staging texture here and otherwise evicts the new Z buffer before
# binding it. Keep native D3D9 and DXVK on their original lock path.
patch('vmware_vga_dxvk.c', [(
    '    if (!direct_lock_texture &&\n        (!surface->d3d9_has_bounce || surface->d3d9_bounce == NULL)) {',
    '''    if (!direct_lock_texture &&
        surface->d3d9_resource_type == VMSVGA3D_D3D9_HOST_RESOURCE_SURFACE &&
        (surface->d3d9_usage & VMSVGA3D_DXVK_D3DUSAGE_DEPTHSTENCIL) != 0 &&
        ''' + select + ''') {
        direct_lock_texture = true;
    }

    if (!direct_lock_texture &&
        (!surface->d3d9_has_bounce || surface->d3d9_bounce == NULL)) {'''),
    # Rendering another face must preserve the other five faces. Both resource
    # compatibility checks must agree, or the CPU shadow overwrites GPU output.
    ('case VMSVGA3D_D3D9_RESOURCE_USE_COLOR_TARGET:\n        return (surface->d3d9_resource_type',
     '''case VMSVGA3D_D3D9_RESOURCE_USE_COLOR_TARGET:
        if (plan->primary.resource_type == VMSVGA3D_DXVK_D3D9_RTYPE_CUBETEXTURE &&
            surface->d3d9_resource_type == VMSVGA3D_D3D9_HOST_RESOURCE_CUBE_TEXTURE) {
            return (surface->d3d9_usage & VMSVGA3D_DXVK_D3DUSAGE_RENDERTARGET) != 0;
        }
        return (surface->d3d9_resource_type''')])
patch('vmware_vga_vgpu9.c', [(
    'case VMSVGA3D_D3D9_RESOURCE_USE_COLOR_TARGET:\n        compatible =\n            (before.resource_type == VMSVGA3D_D3D9_HOST_RESOURCE_TEXTURE ||',
    '''case VMSVGA3D_D3D9_RESOURCE_USE_COLOR_TARGET:
        compatible =
            ((plan.primary.resource_type == D3D9_RTYPE_CUBE_TEXTURE &&
              before.resource_type == VMSVGA3D_D3D9_HOST_RESOURCE_CUBE_TEXTURE) ||
             before.resource_type == VMSVGA3D_D3D9_HOST_RESOURCE_TEXTURE ||''')])
