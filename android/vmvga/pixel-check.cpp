// Offline D3D9 test. No guest disk or display server required.
#include <cstdio>
#include <cstring>
#include <cstdint>
#include <d3d9.h>
#include <vulkan/vulkan.h>

static void report(const char* name, bool supported) {
    printf("SANAKA %s %d\n", name, supported ? 1 : 0);
    fflush(stdout);
}

static bool checkVulkan() {
    VkApplicationInfo app{VK_STRUCTURE_TYPE_APPLICATION_INFO};
    app.pApplicationName="Sanaka";
    app.apiVersion=VK_API_VERSION_1_1;
    VkInstanceCreateInfo create{VK_STRUCTURE_TYPE_INSTANCE_CREATE_INFO};
    create.pApplicationInfo=&app;
    VkInstance instance;
    if(vkCreateInstance(&create,nullptr,&instance)!=VK_SUCCESS)return false;
    uint32_t count=1;
    VkPhysicalDevice gpu;
    VkResult result=vkEnumeratePhysicalDevices(instance,&count,&gpu);
    bool available=false;
    if((result==VK_SUCCESS || result==VK_INCOMPLETE) && count){
        VkPhysicalDeviceProperties props{};
        VkPhysicalDeviceFeatures features{};
        vkGetPhysicalDeviceProperties(gpu,&props);
        vkGetPhysicalDeviceFeatures(gpu,&features);
        available=props.apiVersion>=VK_API_VERSION_1_1;
        if(available){
            report("vulkan",true);
            report("bc",features.textureCompressionBC);
            report("clip",features.shaderClipDistance);
        }
    }
    vkDestroyInstance(instance,nullptr);
    return available;
}
#define CHECK(call) do { HRESULT hr=(call); if (hr<0) {printf("%s: %x\n",#call,(unsigned)hr);return 1;} } while(0)
int main() {
    if(!checkVulkan()){report("vulkan",false);return 1;}
    auto api=Direct3DCreate9(D3D_SDK_VERSION);
    if(!api)return 1;
    D3DCAPS9 caps{};
    report("shaders",SUCCEEDED(api->GetDeviceCaps(0,D3DDEVTYPE_HAL,&caps)) &&
           caps.PixelShaderVersion>=D3DPS_VERSION(3,0) && caps.VertexShaderVersion>=D3DVS_VERSION(3,0));
    auto format=[&](DWORD usage,D3DFORMAT fmt){
        return SUCCEEDED(api->CheckDeviceFormat(0,D3DDEVTYPE_HAL,D3DFMT_X8R8G8B8,usage,D3DRTYPE_TEXTURE,fmt));
    };
    report("srgb",format(D3DUSAGE_QUERY_SRGBREAD,D3DFMT_A8R8G8B8) &&
         format(D3DUSAGE_RENDERTARGET|D3DUSAGE_QUERY_SRGBWRITE,D3DFMT_A8R8G8B8));
    report("blend",format(D3DUSAGE_RENDERTARGET|D3DUSAGE_QUERY_POSTPIXELSHADER_BLENDING,D3DFMT_A8R8G8B8));
    uint32_t size[]={64,64};
    D3DPRESENT_PARAMETERS p={};
    p.hDeviceWindow=(HWND)size; p.BackBufferWidth=p.BackBufferHeight=64;
    p.BackBufferFormat=D3DFMT_X8R8G8B8; p.BackBufferCount=1;
    p.Windowed=true; p.SwapEffect=D3DSWAPEFFECT_DISCARD;
    IDirect3DDevice9* device=nullptr;
    CHECK(api->CreateDevice(0,D3DDEVTYPE_HAL,p.hDeviceWindow,D3DCREATE_HARDWARE_VERTEXPROCESSING|D3DCREATE_MULTITHREADED,&p,&device));
    report("device",true);
    IDirect3DSurface9 *src=nullptr,*dst=nullptr;
    CHECK(device->GetRenderTarget(0,&src));
    CHECK(device->CreateOffscreenPlainSurface(64,64,p.BackBufferFormat,D3DPOOL_SYSTEMMEM,&dst,nullptr));
    CHECK(device->Clear(0,nullptr,D3DCLEAR_TARGET,0xff163c7a,1,0));
    struct Vertex {float x,y,z,w; uint32_t color;} v[]={{0,0,0,1,0xff24cc88},{64,0,0,1,0xff24cc88},{0,64,0,1,0xff24cc88}};
    CHECK(device->SetFVF(D3DFVF_XYZRHW|D3DFVF_DIFFUSE));
    CHECK(device->SetRenderState(D3DRS_CULLMODE,D3DCULL_NONE));
    CHECK(device->SetRenderState(D3DRS_LIGHTING,FALSE));
    CHECK(device->BeginScene());
    CHECK(device->DrawPrimitiveUP(D3DPT_TRIANGLELIST,1,v,sizeof(Vertex)));
    CHECK(device->EndScene());
    CHECK(device->GetRenderTargetData(src,dst));
    D3DLOCKED_RECT r;
    CHECK(dst->LockRect(&r,nullptr,D3DLOCK_READONLY));
    auto pixel=[&](int i){return ((uint32_t*)((char*)r.pBits+r.Pitch*i))[i]&0xffffff;};
    bool ok=pixel(8)==0x24cc88 && pixel(56)==0x163c7a;
    report("pixels",ok);
    printf("triangle=%06x background=%06x %s\n",pixel(8),pixel(56),ok?"PASS":"FAIL");
    dst->UnlockRect();
    // Sample DXT1, DXT3 and DXT5 through the actual D3D9 texture upload path.
    struct TexVertex { float x,y,z,w,u,v; } quad[]={{0,0,0,1,0,0},{64,0,0,1,1,0},{0,64,0,1,0,1}};
    CHECK(device->SetFVF(D3DFVF_XYZRHW|D3DFVF_TEX1));
    D3DFORMAT formats[]={D3DFMT_DXT1,D3DFMT_DXT3,D3DFMT_DXT5};
    bool dxt=true;
    for(auto fmt:formats){
        IDirect3DTexture9 *tex=nullptr;
        CHECK(device->CreateTexture(4,4,1,0,fmt,D3DPOOL_MANAGED,&tex,nullptr));
        CHECK(tex->LockRect(0,&r,nullptr,0));
        auto data=static_cast<uint8_t*>(r.pBits);
        if(fmt!=D3DFMT_DXT1){memset(data,0xff,8);data+=8;}
        memset(data,0,8);data[1]=0xf8;
        CHECK(tex->UnlockRect(0));
        CHECK(device->SetTexture(0,tex));
        CHECK(device->Clear(0,nullptr,D3DCLEAR_TARGET,0xff000000,1,0));
        CHECK(device->BeginScene());
        CHECK(device->DrawPrimitiveUP(D3DPT_TRIANGLELIST,1,quad,sizeof(TexVertex)));
        CHECK(device->EndScene());
        CHECK(device->GetRenderTargetData(src,dst));
        CHECK(dst->LockRect(&r,nullptr,D3DLOCK_READONLY));
        printf("DXT%c pixel=%06x\n",unsigned(fmt)>>24,pixel(8));
        dxt &= pixel(8)==0xff0000 && pixel(56)==0;
        dst->UnlockRect();tex->Release();
    }
    report("dxt",dxt);
    dst->Release();src->Release();device->Release();api->Release();
    return ok?0:1;
}
