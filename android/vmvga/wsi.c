#include "include/vmware_vga_dxvk_wsi.h"
struct vmsvga3d_dxvk_wsi_s { uint32_t width, height; };
VMSVGA3DDxvkWsi *vmsvga3d_dxvk_wsi_create(uint32_t w, uint32_t h, Error **errp)
{
    VMSVGA3DDxvkWsi *s = g_new(VMSVGA3DDxvkWsi, 1);
    vmsvga3d_dxvk_wsi_resize(s, w, h);
    return s;
}
void vmsvga3d_dxvk_wsi_destroy(VMSVGA3DDxvkWsi *s) { g_free(s); }
void vmsvga3d_dxvk_wsi_resize(VMSVGA3DDxvkWsi *s, uint32_t w, uint32_t h)
{
    s->width = w;
    s->height = h;
}
void *vmsvga3d_dxvk_wsi_window(VMSVGA3DDxvkWsi *s) { return s; }
