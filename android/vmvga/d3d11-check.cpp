// Offline VMVGA host capability probe. Only report a working device after a GPU round trip.
#include <cstdio>
#include <cstdint>
#include <cstring>
#include <d3d11_1.h>
#include <vulkan/vulkan.h>

static void features() {
    VkApplicationInfo app{VK_STRUCTURE_TYPE_APPLICATION_INFO};
    app.apiVersion=VK_API_VERSION_1_1;
    VkInstanceCreateInfo info{VK_STRUCTURE_TYPE_INSTANCE_CREATE_INFO};
    info.pApplicationInfo=&app;
    VkInstance vk;
    if(vkCreateInstance(&info,nullptr,&vk)!=VK_SUCCESS)return;
    VkPhysicalDevice gpu; uint32_t count=1;
    if(vkEnumeratePhysicalDevices(vk,&count,&gpu)>=0 && count){
        VkPhysicalDeviceFeatures f{};
        vkGetPhysicalDeviceFeatures(gpu,&f);
        printf("BC=%u clip=%u cull=%u geometry=%u tessellation=%u depthClamp=%u fill=%u multiViewport=%u blend2=%u multiDraw=%u\n",
            f.textureCompressionBC,f.shaderClipDistance,f.shaderCullDistance,f.geometryShader,
            f.tessellationShader,f.depthClamp,f.fillModeNonSolid,f.multiViewport,f.dualSrcBlend,f.multiDrawIndirect);
    }
    vkDestroyInstance(vk,nullptr);
}

#define CHECK(x) do { const HRESULT hr=(x); if(FAILED(hr)){printf("%s failed %08x\n",#x,(unsigned)hr);return 1;} } while(0)
int main(){
    features();
    ID3D11Device *dev=nullptr;ID3D11DeviceContext *ctx=nullptr;
    D3D_FEATURE_LEVEL requested=D3D_FEATURE_LEVEL_11_0,level{};
    CHECK(D3D11CreateDevice(nullptr,D3D_DRIVER_TYPE_HARDWARE,nullptr,0,&requested,1,D3D11_SDK_VERSION,&dev,&level,&ctx));
    if(level!=requested || !dev || !ctx)return 2;
    ID3D11DeviceContext1 *ctx1=nullptr;
    CHECK(ctx->QueryInterface(__uuidof(ID3D11DeviceContext1),(void**)&ctx1));
    D3D11_TEXTURE2D_DESC desc{};
    desc.Width=desc.Height=16;desc.ArraySize=desc.MipLevels=desc.SampleDesc.Count=1;
    desc.Format=DXGI_FORMAT_R8G8B8A8_UNORM;desc.BindFlags=D3D11_BIND_RENDER_TARGET;
    ID3D11Texture2D *target=nullptr,*copy=nullptr;ID3D11RenderTargetView *rtv=nullptr;
    CHECK(dev->CreateTexture2D(&desc,nullptr,&target));
    CHECK(dev->CreateRenderTargetView(target,nullptr,&rtv));
    desc.Usage=D3D11_USAGE_STAGING;desc.BindFlags=0;desc.CPUAccessFlags=D3D11_CPU_ACCESS_READ;
    CHECK(dev->CreateTexture2D(&desc,nullptr,&copy));
    float color[]={1.f,0.25f,0.5f,1.f};
    ctx->ClearRenderTargetView(rtv,color);ctx->CopyResource(copy,target);
    D3D11_MAPPED_SUBRESOURCE map{};
    CHECK(ctx->Map(copy,0,D3D11_MAP_READ,0,&map));
    bool ok=true;
    for(unsigned y=0;y<16;y++)for(unsigned x=0;x<16;x++){
        auto p=(uint8_t*)map.pData+y*map.RowPitch+4*x;
        ok&=p[0]==255 && p[1]==64 && p[2]==128 && p[3]==255;
    }
    ctx->Unmap(copy,0);copy->Release();rtv->Release();target->Release();
    ctx1->Release();ctx->Release();dev->Release();
    printf("SANAKA D3D11 %s level=%04x\n",ok?"PASS":"FAIL",unsigned(level));
    return ok?0:3;
}
