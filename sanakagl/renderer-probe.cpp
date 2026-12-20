// One isolated process per backend. Exercise VMVGA's 64-bit D3D9 ABI with
// the same shader, vertex upload, draw workload and synchronized readback.
#include <algorithm>
#include <chrono>
#include <cstdint>
#include <cstdio>
#include <cstdlib>
#include <cstring>
#ifdef _WIN32
#ifndef NOMINMAX
#define NOMINMAX
#endif
#include <windows.h>
#else
#include <dlfcn.h>
#endif

using U=uint32_t;
struct Present {
    U width,height,format,count,samples,quality,swap;
    void *window;
    U windowed,depth,zformat,flags,refresh,interval;
};
struct Lock { int pitch; unsigned char *data; };
static_assert(sizeof(Present)==64 && sizeof(Lock)==16);
template<class... Args> void call(void *obj,U index,Args... args) {
    using Fn=int(*)(void*,Args...);
    auto fn=reinterpret_cast<Fn>((*static_cast<void***>(obj))[index]);
    if(!fn || fn(obj,args...)<0) { std::fprintf(stderr,"probe method %u failed\n",index);std::exit(1); }
}

int main(int argc,char **argv) {
    if(argc!=2) return 1;
    bool gl=!std::strcmp(argv[1],"opengl");
    if(!gl && std::strcmp(argv[1],"default")) return 1;
    constexpr U w=512,h=384;
#ifdef _WIN32
    SetErrorMode(SEM_FAILCRITICALERRORS|SEM_NOGPFAULTERRORBOX);
    auto lib=LoadLibraryExW(gl?L"sanakagl.dll":L"d3d9.dll",nullptr,
        LOAD_LIBRARY_SEARCH_SYSTEM32|(gl?LOAD_LIBRARY_SEARCH_APPLICATION_DIR:0));
    if(!lib) return 1;
    auto symbol=[&](const char *name){return GetProcAddress(lib,name);};
    auto window=CreateWindowExW(0,L"STATIC",L"Sanaka",WS_POPUP,0,0,w,h,nullptr,nullptr,nullptr,nullptr);
    if(!window) return 1;
#else
    auto lib=dlopen(gl?"libsanakagl.so":"libdxvk_d3d9.so",RTLD_NOW|RTLD_LOCAL);
    if(!lib) return 1;
    auto symbol=[&](const char *name){return dlsym(lib,name);};
    U window[]={w,h}; // DXVK Native's offscreen WSI uses a width/height pair.
#endif
    auto create=reinterpret_cast<void*(*)(U)>(symbol("Direct3DCreate9"));
    auto batch=gl?reinterpret_cast<void(*)(void*,int)>(symbol("SanakaGLBatch")):nullptr;
    void *api=create?create(32):nullptr;
    if(!api) return 1;
    Present present{w,h,22,1,0,0,1,window,1,0,0,0,0,0x80000000u};
    void *dev,*src,*dst,*vs,*ps,*layout,*vb,*data;
    call(api,16,0u,1u,present.window,0x44u,&present,&dev);
    call(dev,38,0u,&src);
    call(dev,36,w,h,22u,2u,&dst,nullptr);
    U vert[]={0xfffe0200,0x0200001f,0x80000000,0x900f0000,0x02000001,0xc00f0000,0x90e40000,0xffff};
    U frag[]={0xffff0200,0x02000001,0x800f0800,0xa0e40000,0xffff};
    if(gl) {
        call(dev,91,vert,&vs,U(sizeof(vert)));call(dev,106,frag,&ps,U(sizeof(frag)));
    } else {
        call(dev,91,vert,&vs);call(dev,106,frag,&ps);
    }
    call(dev,92,vs);call(dev,107,ps);
    unsigned char elements[]={0,0,0,0,3,0,0,0,255,0,0,0,17,0,0,0};
    call(dev,86,elements,&layout);call(dev,87,layout);
    float vertices[]={-1,1,0,1, 1,1,0,1, -1,-1,0,1};
    call(dev,26,U(sizeof(vertices)),0u,0u,0u,&vb,nullptr);
    call(vb,11,0u,U(sizeof(vertices)),&data,0u);std::memcpy(data,vertices,sizeof(vertices));call(vb,12);
    call(dev,100,0u,vb,0u,16u);call(dev,57,22u,1u);call(dev,57,7u,0u);
    auto frame=[&](U index){
        if(batch) batch(dev,1);
        call(dev,43,0u,nullptr,1u,0xff163c7au,1.f,0u);
        call(dev,41);
        for(U i=0;i<32;i++) {
            float red=float((index+i+1)%2);
            float color[]={red,1.f-red,0.f,1.f};
            call(dev,109,0u,color,1u);call(dev,81,4u,0u,1u);
        }
        call(dev,42);
        call(dev,32,src,dst);
        Lock lock{};call(dst,13,&lock,nullptr,16u);
        auto pixel=[&](U x,U y){U v;std::memcpy(&v,lock.data+y*lock.pitch+x*4,4);return v&0xffffff;};
        bool ok=lock.data && lock.pitch>=int(w*4) && pixel(16,16)==(index%2?0xff0000u:0xff00u)
            && pixel(w-16,h-16)==0x163c7au;
        call(dst,14);
        if(batch) batch(dev,0);
        if(!ok) std::exit(1);
    };
    frame(0);frame(1); // Exclude initialization and first shader compilation.
    using Clock=std::chrono::steady_clock;
    long long samples[5];
    for(auto &sample:samples) {
        auto t=Clock::now();
        for(U i=0;i<4;i++) frame(i);
        sample=std::chrono::duration_cast<std::chrono::nanoseconds>(Clock::now()-t).count()/4;
    }
    std::sort(samples,samples+5);
    for(void *obj:{vb,layout,vs,ps,src,dst,dev,api}) call(obj,2);
    std::printf("SANAKA_TIME_NS %lld\n",samples[2]);
    return 0;
}
