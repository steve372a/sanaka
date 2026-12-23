// Exercise the VMVGA ABI through a separately linked library, including the
// vertex and pixel shader translators. Runs on both Windows and Android.
#include <cstdint>
#include <cstdio>
#include <cstring>
#include <cstdlib>
#include <thread>
#include <initializer_list>
using U=uint32_t;
extern "C" void *Direct3DCreate9(U);
extern "C" void SanakaGLBatch(void *,int);
#if defined(__ANDROID__) || defined(_WIN32)
extern "C" int SanakaGLQueueScreen(void *,void *);
extern "C" int SanakaGLUpload(void *,const void *,U,U);
extern "C" int SanakaGLReadShadow(void *,void *,U,U);
#endif
template<typename... Args> void call(void *obj,U index,Args... args) {
    using Fn=int(*)(void*,Args...);
    auto method=reinterpret_cast<Fn>((*static_cast<void***>(obj))[index]);
    if(!method || method(obj,args...)<0) {fprintf(stderr,"method %u failed\n",index);exit(1);}
}
int main() {
    auto api=Direct3DCreate9(32);
    if(!api) return 1;
    U params[]={64,64,21};
    void *dev,*src,*dst,*vb,*layout,*vs,*ps;
    call(api,16,0u,1u,nullptr,0u,params,&dev);
    call(dev,38,0u,&src);
    call(dev,36,64u,64u,22u,2u,&dst,nullptr);
    call(dev,43,0u,nullptr,1u,0xff163c7au,1.f,0u);
    // vs_2_0 dcl_position v0, mov oPos,v0
    U vert[]={0xfffe0200,0x0200001f,0x80000000,0x900f0000,0x02000001,0xc00f0000,0x90e40000,0xffff};
    // ps_2_0 mov oC0,c0
    U frag[]={0xffff0200,0x02000001,0x800f0800,0xa0e40000,0xffff};
    call(dev,91,vert,&vs,U(sizeof(vert))); call(dev,106,frag,&ps,U(sizeof(frag)));
    call(dev,92,vs); call(dev,107,ps);
    float color[]={0,1,0,1}; call(dev,109,0u,color,1u);
    float vertices[]={-1,1,0,1, 1,1,0,1, -1,-1,0,1};
    uint8_t elements[]={0,0,0,0,3,0,0,0, 255,0,0,0,17,0,0,0};
    call(dev,86,elements,&layout); call(dev,87,layout);
    call(dev,26,U(sizeof(vertices)),0u,0u,0u,&vb,nullptr);
    void *memory;
    call(vb,11,0u,U(sizeof(vertices)),&memory,0u); memcpy(memory,vertices,sizeof(vertices)); call(vb,12);
    call(dev,100,0u,vb,0u,16u); call(dev,57,22u,1u);
    call(dev,81,4u,0u,1u); call(dev,32,src,dst);
    struct {int pitch; uint8_t *data;} lock;
    call(dst,13,&lock,nullptr,16u);
    auto pixel=[&](int i){U value;memcpy(&value,lock.data+lock.pitch*i+i*4,4);return value&0xffffff;};
    bool ok=pixel(8)==0x00ff00 && pixel(56)==0x163c7a;
    printf("triangle=%06x background=%06x %s\n",pixel(8),pixel(56),ok?"PASS":"FAIL");
    call(dst,14);
    // VS2 writes scalar oFog, PS2 reads diffuse despite no oD0 output.
    U fogVS[]={0xfffe0200,0x0200001f,0x80000000,0x900f0000,
               0x02000001,0xc00f0000,0x90e40000,0x02000001,0xc0010001,0x90000000,0xffff};
    U diffusePS[]={0xffff0200,0x0200001f,0x80000000,0x900f0000,
                   0x02000001,0x800f0800,0x90e40000,0xffff};
    void *fog,*diffuse;
    call(dev,91,fogVS,&fog,U(sizeof(fogVS)));call(dev,106,diffusePS,&diffuse,U(sizeof(diffusePS)));
    call(dev,92,fog);call(dev,107,diffuse);
    call(dev,81,4u,0u,1u);call(dev,32,src,dst);call(dst,13,&lock,nullptr,16u);
    printf("fog + default diffuse=%06x\n",pixel(8));ok &= pixel(8)==0xffffff && pixel(56)==0x163c7a;
    call(dst,14);call(dev,92,vs);call(dev,107,ps);call(fog,2);call(diffuse,2);
    // BIOS submits XYZRHW + packed ARGB without a vertex or pixel shader.
    struct Vertex {float x,y,z,rhw; U color;};
    Vertex points[]={{0,0,0,1,0xffea3344},{63,0,0,1,0xffea3344},{0,63,0,1,0xffea3344}};
    uint8_t decl[]={0,0,0,0,3,0,9,0, 0,0,16,0,4,0,10,0, 255,0,0,0,17,0,0,0};
    void *fixedLayout,*fixedBuffer;
    call(dev,86,decl,&fixedLayout);call(dev,87,fixedLayout);
    call(dev,26,U(sizeof(points)),0u,0u,0u,&fixedBuffer,nullptr);
    call(fixedBuffer,11,0u,U(sizeof(points)),&memory,0u);memcpy(memory,points,sizeof(points));call(fixedBuffer,12);
    call(dev,100,0u,fixedBuffer,0u,20u);call(dev,92,(void*)nullptr);call(dev,107,(void*)nullptr);
    call(dev,81,4u,0u,1u);call(dev,32,src,dst);call(dst,13,&lock,nullptr,16u);
    printf("fixed=%06x\n",pixel(8));ok=ok && pixel(8)==0xea3344 && pixel(56)==0x163c7a;
    call(dst,14);
    // Repeat the same draw, then toggle alpha rejection without changing vertices.
    call(dev,57,25u,1u);
    for(U reject:{0u,0u,1u,0u}){
        call(dev,57,15u,reject);
        call(dev,43,0u,nullptr,1u,0xff163c7au,1.f,0u);
        call(dev,81,4u,0u,1u);call(dev,32,src,dst);call(dst,13,&lock,nullptr,16u);
        ok &= pixel(8)==(reject?0x163c7a:0xea3344) && pixel(56)==0x163c7a;
        call(dst,14);
    }
    call(dev,57,25u,8u);call(dev,107,ps);
    call(dev,81,4u,0u,1u);call(dev,32,src,dst);call(dst,13,&lock,nullptr,16u);
    printf("mixed XYZRHW + PS=%06x\n",pixel(8));ok=ok && pixel(8)==0x00ff00 && pixel(56)==0x163c7a;
    call(dst,14);call(dev,92,vs);
    call(dev,43,0u,nullptr,1u,0xff163c7au,1.f,0u);
    call(dev,81,4u,0u,1u);call(dev,32,src,dst);call(dst,13,&lock,nullptr,16u);
    printf("POSITIONT with bound VS=%06x\n",pixel(8));ok &= pixel(8)==0x00ff00 && pixel(56)==0x163c7a;
    call(dst,14);call(dev,87,layout);call(dev,100,0u,vb,0u,16u);
    call(dev,43,0u,nullptr,1u,0xff163c7au,1.f,0u);
    call(dev,81,4u,0u,1u);call(dev,32,src,dst);call(dst,13,&lock,nullptr,16u);
    printf("restored VS=%06x\n",pixel(8));ok &= pixel(8)==0x00ff00 && pixel(56)==0x163c7a;
    call(dst,14);call(dev,92,(void*)nullptr);
    call(dev,43,0u,nullptr,1u,0xff163c7au,1.f,0u);
    call(dev,81,4u,0u,1u);call(dev,32,src,dst);call(dst,13,&lock,nullptr,16u);
    printf("mixed XYZ + PS=%06x\n",pixel(8));ok=ok && pixel(8)==0x00ff00 && pixel(56)==0x163c7a;
    call(dst,14);call(dev,92,vs);
    call(fixedBuffer,2);call(fixedLayout,2);
    // Exercise the same depth upload and six render-to-texture faces as CubeMap.
    void *z,*cube,*cubeVS,*cubePS;
    call(dev,29,64u,64u,80u,0u,0u,0,&z,nullptr);
    call(z,13,&lock,nullptr,0u);
    if(lock.pitch!=128) return 1;
    for(int y=0;y<64;y++) {
        memset(lock.data+y*lock.pitch,0,32);
        memset(lock.data+y*lock.pitch+32,255,96);
    }
    call(z,14);call(dev,39,z);
    call(dev,57,23u,2u); // LESS, so a fragment at z=0 fails against z=0.
    call(dev,43,0u,nullptr,1u,0xff000000u,1.f,0u);
    call(dev,81,4u,0u,1u);call(dev,32,src,dst);call(dst,13,&lock,nullptr,16u);
    bool depthOK=pixel(8)==0 && pixel(24)==0x00ff00;
    printf("D16 near=%06x far=%06x %s\n",pixel(8),pixel(24),depthOK?"PASS":"FAIL");
    ok &= depthOK;
    call(dst,14);call(dev,39,nullptr);
    call(api,10,0u,1u,22u,1u,5u,21u);
    call(dev,25,16u,1u,1u,21u,0u,&cube,nullptr);
    // vs_2_0: position passthrough, oT0 = c0. ps_2_0: texld from s0 (cube).
    U cv[]={0xfffe0200,0x0200001f,0x80000000,0x900f0000,0x02000001,0xc00f0000,0x90e40000,
            0x02000001,0xe00f0000,0xa0e40000,0xffff};
    U cp[]={0xffff0200,0x0200001f,0x80000000,0xb00f0000,0x0200001f,0x98000000,0xa00f0800,
            0x03000042,0x800f0000,0xb0e40000,0xa0e40800,0x02000001,0x800f0800,0x80e40000,0xffff};
    call(dev,91,cv,&cubeVS,U(sizeof(cv)));call(dev,106,cp,&cubePS,U(sizeof(cp)));
    call(dev,92,cubeVS);call(dev,107,cubePS);
    bool cubeOK=true;
    for(U pass=0;pass<2;pass++) {
        SanakaGLBatch(dev,1);
        call(dev,65,0u,nullptr);
        for(U side=0;side<6;side++) {
            void *face;call(cube,18,side,0u,&face);call(dev,37,0u,face);
            call(dev,43,0u,nullptr,1u,0xff000000u+0x110011u*(1+side+pass),1.f,0u);
            call(face,2);
        }
        call(dev,37,0u,src);call(dev,65,0u,cube);
        for(U side=0;side<6;side++) {
            float dir[4]={};dir[side/2]=(side&1)?-1.f:1.f;
            call(dev,94,0u,dir,1u);call(dev,81,4u,0u,1u);call(dev,32,src,dst);
            call(dst,13,&lock,nullptr,16u);
            cubeOK &= pixel(8)==0x110011u*(1+side+pass);
            call(dst,14);
        }
        SanakaGLBatch(dev,0);
    }
    printf("six cube faces, two frames: %s\n",cubeOK?"PASS":"FAIL");
    ok &= cubeOK;
    // A different vCPU may own the next FIFO pass. Read the same surface
    // twice, overwrite it via a blit, then verify that its shadow changed.
    bool batchOK=true;
    auto transfer=[&](U value) {
        SanakaGLBatch(dev,1);
        call(dev,43,0u,nullptr,1u,value,1.f,0u);
        SanakaGLBatch(dev,1);
        call(dev,34,src,nullptr,dst,nullptr,1u);
        SanakaGLBatch(dev,0);
        for(int i=0;i<2;i++) {
            call(dst,13,&lock,nullptr,16u);
            batchOK &= pixel(7)==(value&0xffffff) && lock.data[3]==255;
            call(dst,14);
        }
        SanakaGLBatch(dev,0);
    };
    std::thread worker(transfer,0x40112233u);worker.join();
    transfer(0x807f32c4u);
    printf("FIFO thread handoff, nested batches and readback: %s\n",batchOK?"PASS":"FAIL");
    ok &= batchOK;
#if defined(__ANDROID__) || defined(_WIN32)
    bool queueOK=!SanakaGLQueueScreen(src,src);
    for(U value:{0x77443322u,0x88412356u}) {
        call(dev,43,0u,nullptr,1u,value,1.f,0u);
        queueOK &= SanakaGLQueueScreen(src,dst)!=0;
        call(dev,43,0u,nullptr,1u,0xff112233u,1.f,0u);
        call(dst,13,&lock,nullptr,16u);
        queueOK &= pixel(7)==(value&0xffffff) && lock.data[3]==255;
        call(dst,14);
    }
    printf("Screen snapshot, slot reuse and XRGB alpha: %s\n",queueOK?"PASS":"FAIL");
    ok &= queueOK;
    bool uploadOK=true;
    for(U width:{8u,11u}) {
        void *texture,*level,*target;
        call(dev,23,width,3u,1u,0u,26u,0u,&texture,nullptr);
        call(texture,18,0u,&level);
        call(dev,36,width,3u,21u,2u,&target,nullptr);
        uint16_t input[33]; U output[33]{};
        for(U i=0;i<width*3;i++)input[i]=uint16_t(0x7a39u+i*0x1537u);
        uploadOK &= !SanakaGLUpload(level,input,width*2-1,3);
        uploadOK &= SanakaGLUpload(level,input,width*2,3)!=0;
        call(dev,34,level,nullptr,target,nullptr,1u);
        uploadOK &= !SanakaGLReadShadow(target,output,width*4,2);
        uploadOK &= SanakaGLReadShadow(target,output,width*4,3)!=0;
        for(U i=0;i<width*3;i++)for(U j=0;j<4;j++)
            uploadOK &= ((output[i]>>(j*8))&255)==17*((input[i]>>(j*4))&15);
        call(level,2); call(texture,2); call(target,2);
    }
    printf("A4R4G4B4 upload, tail and readback: %s\n",uploadOK?"PASS":"FAIL");
    ok &= uploadOK;
#endif
    void *objects[]={z,cube,cubeVS,cubePS,vs,ps,layout,vb,src,dst,dev,api};
    for(auto obj:objects) call(obj,2);
    return ok?0:1;
}
