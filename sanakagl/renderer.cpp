// Private 64-bit D3D9 subset for VMVGA, not a system d3d9.dll replacement.
#include <algorithm>
#include <array>
#include <cstdint>
#include <cstring>
#include <memory>
#include <vector>
#include "context.h"
#include "../android/vmvga/bc.h"

namespace {
using U = uint32_t;
using Byte = uint8_t;
using Fn = void(*)();
constexpr int bad = int(0x8876086c), unsupported = int(0x8876086a);
struct Rect { int l,t,r,b; };
struct Point { int x,y; };
struct View { U x,y,w,h; float low,high; };
struct Lock { int pitch; void *data; };
struct Element { uint16_t stream,offset; Byte type,method,usage,index; };
static_assert(sizeof(void*)==8 && sizeof(Element)==8 && sizeof(Lock)==16);
struct Object;
U release(Object *);
U retain(Object *);
struct Table {
    Fn slots[119]{};
    template<class F> void set(U index,F fn) { slots[index]=reinterpret_cast<Fn>(+fn); }
    Table() { set(1,retain); set(2,release); }
};
Table api,device,texture,cube,volume,surface,buffer,block,query,plain;
// No virtual members: the first field is VMVGA's COM method table.
struct Object {
    Fn *methods;
    U refs=1;
    void (*dispose)(Object*);
    template<class T> Object(Table &table,T*):methods(table.slots),dispose([](Object *o){delete static_cast<T*>(o);}) {}
};
U retain(Object *o) { return ++o->refs; }
U release(Object *o) { U n=--o->refs; if (!n) o->dispose(o); return n; }
template<class T> struct Ref {
    T *p=nullptr;
    Ref() = default;
    Ref(const Ref &r) { *this=r.p; }
    ~Ref() { if (p) release(p); }
    Ref &operator=(const Ref &r) { return *this=r.p; }
    Ref &operator=(T *v) { if (v) retain(v); if (p) release(p); p=v; return *this; }
    T *operator->() const { return p; }
    operator T*() const { return p; }
};
struct Root : Object { Root():Object(api,this){} };
using GL = std::shared_ptr<Context>;
static bool depth(U f) { return f==75 || f==77 || f==80 || f==71; }
static U bc(U f) {
    // DXT2/4 already contain premultiplied RGB and share the DXT3/5 layouts.
    return f==0x31545844?1:(f==0x32545844 || f==0x33545844)?2:(f==0x34545844 || f==0x35545844)?3:0;
}
struct Format { GLenum storage,channels,type; int bytes; };
static Format format(U f) {
    switch(f) {
    case 60: return {GL_RG8_SNORM,GL_RG,GL_BYTE,2};
    case 63: return {GL_RGBA8_SNORM,GL_RGBA,GL_BYTE,4};
    case 64: return {GL_RG16F,GL_RG,GL_HALF_FLOAT,4};
    case 35: return {GL_RGB10_A2,GL_RGBA,GL_UNSIGNED_INT_2_10_10_10_REV,4};
    case 111:return {GL_R16F,GL_RED,GL_HALF_FLOAT,2};
    case 112:return {GL_RG16F,GL_RG,GL_HALF_FLOAT,4};
    case 113:return {GL_RGBA16F,GL_RGBA,GL_HALF_FLOAT,8};
    case 114:return {GL_R32F,GL_RED,GL_FLOAT,4};
    case 115:return {GL_RG32F,GL_RG,GL_FLOAT,8};
    case 116:return {GL_RGBA32F,GL_RGBA,GL_FLOAT,16};
    default:return {GL_RGBA8,GL_RGBA,GL_UNSIGNED_BYTE,0};
    }
}
static bool color(U f) { return format(f).bytes || f==21 || f==22 || f==32 || f==33 || f==28 || f==50 || f==51 || f==81 || (f>=23 && f<=26); }
static int bytes(U f) {
    if(format(f).bytes) return format(f).bytes;
    return f==50 || f==28 ? 1 : ((f>=23 && f<=26) || f==80 || f==81 || f==51 ? 2 : 4);
}
static bool valid(U w,U h) { return w && h && w<=8192 && h<=8192 && uint64_t(w)*h<=16777216; }
struct Image : Object {
    GL gl;
    U w,h,fmt;
    GLuint id=0,colorFbo=0;
    std::vector<Byte> cpu;
    bool dirty=false,locked=false,readOnly=false,rendered=false;
    Image(GL g,U width,U height,U format):Object(surface,this),gl(g),w(width),h(height),fmt(format) {}
    bool stale=false;
    void written() { rendered=true; stale=true; }
    ~Image() {
        if(!id) return;
        Current c(*gl); if(!c.ok) return;
        if(colorFbo) glDeleteFramebuffers(1,&colorFbo);
        glDeleteTextures(1,&id);
    }
    Rect bounds() const { return {0,0,int(w),int(h)}; }
    bool contains(Rect r) const {return r.l>=0 && r.t>=0 && r.l<r.r && r.t<r.b && r.r<=int(w) && r.b<=int(h);}
    // CPU storage uses D3D byte order. Row zero maps to GL's bottom row for
    // both texture sampling and scanout. Only vertex projection flips Y.
    void convert(std::vector<Byte> &rgba,bool upload) {
        if(fmt==21 || fmt==22) {
            const Byte *src=upload?cpu.data():rgba.data();
            Byte *dst=upload?rgba.data():cpu.data();
            U alpha=fmt==22?0xff000000u:0;
            for(U i=0;i<w*h;i++) {
                U v; memcpy(&v,src+4*i,4);
                v=(v&0xff00ff00u)|((v&255)<<16)|((v>>16)&255)|alpha;
                memcpy(dst+4*i,&v,4);
            }
            return;
        }
        for(U i=0;i<w*h;i++) {
            Byte *p=cpu.data()+i*bytes(fmt), *q=rgba.data()+i*4;
            if (fmt==32 || fmt==33) {
                if (!upload) std::swap(p,q);
                memcpy(q,p,4); if(fmt==33) q[3]=255;
            } else if (fmt==50 || fmt==28 || fmt==51 || fmt==81) {
                if (upload) {
                    q[0]=q[1]=q[2]=fmt==28?0:p[fmt==81];
                    q[3]=fmt==28?p[0]:fmt==51?p[1]:255;
                } else {
                    p[0]=q[fmt==28?3:0];
                    if(fmt==51 || fmt==81) p[1]=q[fmt==51?3:0];
                }
            } else {
                U a=fmt==25?1:fmt==26?4:0, b=fmt==26?4:5, g=fmt==23?6:b;
                U bits[]={b,g,b,a}, shifts[]={b+g,b,0,2*b+g};
                U v=upload?(p[0]|(U(p[1])<<8)):0;
                for(int k=0;k<4;k++) {
                    U mask=(1u<<bits[k])-1;
                    if(upload) q[k]=mask?((v>>shifts[k])&mask)*255/mask:255;
                    else v|=((q[k]*mask+127)/255)<<shifts[k];
                }
                if(!upload) {p[0]=v; p[1]=v>>8;}
            }
        }
    }
    GLuint gpu() {
        auto spec=format(fmt);
        if (!id) {
            glGenTextures(1,&id); glBindTexture(GL_TEXTURE_2D,id);
            glTexParameteri(GL_TEXTURE_2D,GL_TEXTURE_MIN_FILTER,GL_NEAREST);
            glTexParameteri(GL_TEXTURE_2D,GL_TEXTURE_MAG_FILTER,GL_NEAREST);
            if (depth(fmt)) glTexImage2D(GL_TEXTURE_2D,0,GL_DEPTH24_STENCIL8,w,h,0,GL_DEPTH_STENCIL,GL_UNSIGNED_INT_24_8,nullptr);
            else glTexImage2D(GL_TEXTURE_2D,0,spec.storage,w,h,0,spec.channels,spec.type,nullptr);
        }
        if (dirty && depth(fmt)) {
            // The private VMVGA upload carries D16, D32 or D24[SX]8 rows.
            // GL_UNSIGNED_INT_24_8 stores depth in the high 24 bits.
            std::vector<U> packed(w*h);
            for (U i=0;i<w*h;i++) {
                U value=0;
                memcpy(&value,cpu.data()+i*bytes(fmt),bytes(fmt));
                if(fmt==80) value=(value<<16)|(value&0xff00);
                else if(fmt!=75) value&=0xffffff00u;
                packed[i]=value;
            }
            glBindTexture(GL_TEXTURE_2D,id);
            glPixelStorei(GL_UNPACK_ALIGNMENT,1);
            glTexSubImage2D(GL_TEXTURE_2D,0,0,0,w,h,GL_DEPTH_STENCIL,GL_UNSIGNED_INT_24_8,packed.data());
            dirty=false;
        } else if (dirty) {
            glBindTexture(GL_TEXTURE_2D,id);
            std::vector<Byte> rgba;
#ifdef _WIN32
            if(fmt==21) spec={GL_RGBA8,GL_BGRA,GL_UNSIGNED_BYTE,4};
#endif
            if(!spec.bytes) {
                rgba.resize(w*h*4);
                if(bc(fmt)) sanakaDecodeBC(rgba.data(),cpu.data(),bc(fmt),w,h,1);
                else convert(rgba,true);
            }
            glPixelStorei(GL_UNPACK_ALIGNMENT,1);
            glTexSubImage2D(GL_TEXTURE_2D,0,0,0,w,h,spec.channels,spec.type,spec.bytes?cpu.data():rgba.data());
            dirty=false;
        }
        return id;
    }
    // Readback, blits and cube copies need only the color attachment.
    void bindColor(GLenum target) {
        GLuint tex=gpu();
        bool init=!colorFbo;
        if(init) glGenFramebuffers(1,&colorFbo);
        glBindFramebuffer(target,colorFbo);
        if(init) glFramebufferTexture2D(target,GL_COLOR_ATTACHMENT0,GL_TEXTURE_2D,tex,0);
    }
    bool read(Image &source) {
        if(depth(fmt) || bc(fmt) || depth(source.fmt) || source.w!=w || source.h!=h) return false;
        Current c(*gl); if(!c.ok) return false;
        source.bindColor(GL_READ_FRAMEBUFFER);
        cpu.resize(w*h*bytes(fmt));
        auto spec=format(fmt);
#ifdef _WIN32
        if(fmt==21 || fmt==22) spec={GL_RGBA8,GL_BGRA,GL_UNSIGNED_BYTE,4};
#endif
        std::vector<Byte> rgba(spec.bytes?0:w*h*4);
        glPixelStorei(GL_PACK_ALIGNMENT,1);
        glReadPixels(0,0,w,h,spec.channels,spec.type,spec.bytes?cpu.data():rgba.data());
        if (glGetError()!=GL_NO_ERROR) return false;
        if(!spec.bytes) convert(rgba,false);
        else if(fmt==22) for(U i=3;i<w*h*4;i+=4) cpu[i]=255;
        dirty=this!=&source;
        stale=false;
        return true;
    }
    int lock(Lock *out,const Rect *rect,U flags) {
        Rect r=rect?*rect:bounds();
        if(locked || !contains(r)) return bad;
        // A native depth surface has no staging texture. VMVGA replaces the
        // entire shadow, never expose stale depth bytes for readback.
        if(depth(fmt) && (rect || (flags&0x10))) return bad;
        if(bc(fmt)) {
            if((r.l|r.t)&3) return bad;
            U blockBytes=bc(fmt)==1?8:16;
            out->pitch=((w+3)/4)*blockBytes;
            cpu.resize(out->pitch*((h+3)/4));
            out->data=cpu.data()+(r.t/4)*out->pitch+(r.l/4)*blockBytes;
            locked=true;readOnly=flags&0x10;return 0;
        }
        if(stale && !dirty && !depth(fmt) && !(flags&0x2000) && !read(*this)) return bad;
        cpu.resize(w*h*bytes(fmt));
        out->pitch=w*bytes(fmt); out->data=cpu.data()+(r.t*w+r.l)*bytes(fmt);
        locked=true; readOnly=flags&0x10; return 0;
    }
    int unlock() { if(!locked) return bad; locked=false; if(!readOnly) { dirty=true; stale=false; } return 0; }
};
struct Texture : Object {
    GLenum target=GL_TEXTURE_2D;
    GLuint combined=0;
    U slices=1;
    std::vector<Image*> levels;
    Texture(GL gl,U w,U h,U fmt,U n,GLenum kind=GL_TEXTURE_2D,U layers=1):
        Object(kind==GL_TEXTURE_2D?texture:kind==GL_TEXTURE_CUBE_MAP?cube:volume,this),target(kind),slices(layers) {
        U faces=kind==GL_TEXTURE_CUBE_MAP?6:1;
        do {
            for(U face=0;face<faces;face++) levels.push_back(new Image(gl,w,h,fmt));
            if((w==1 && h==1 && layers==1) || levels.size()/faces==n) break;
            layers=std::max(1u,layers/2);
            w=std::max(1u,w/2); h=std::max(1u,h/2);
        } while(true);
    }
    Image *face(U side,U mip) {
        return side<6 && mip<levels.size()/6?levels[mip*6+side]:nullptr;
    }
    GLuint sample() {
        if(target==GL_TEXTURE_2D) return levels[0]->gpu();
        bool init=!combined;
        if(init) glGenTextures(1,&combined);
        glBindTexture(target,combined);
        glPixelStorei(GL_UNPACK_ALIGNMENT,1);
        for(U i=0;i<levels.size();i++) {
            auto *img=levels[i];
            if(!init && !img->dirty && !img->rendered) continue;
            U w=img->w,h=img->h;
            Format spec=format(img->fmt);
            if(target==GL_TEXTURE_3D) {
                U layers=std::max(1u,slices>>i);
                std::vector<Byte> rgba;
                if(!img->cpu.empty()) {
                    rgba.resize(w*h*layers*4);
                    U old=img->h;img->h*=layers;
                    img->convert(rgba,true);img->h=old;
                }
                glTexImage3D(target,i,GL_RGBA8,w,h,layers,0,GL_RGBA,GL_UNSIGNED_BYTE,rgba.empty()?nullptr:rgba.data());
            } else {
                // Each face is also an independent D3D render target. Copy its
                // latest pixels on the GPU, including draws after the upload.
                GLenum faceTarget=GL_TEXTURE_CUBE_MAP_POSITIVE_X+i%6;
                if(init) glTexImage2D(faceTarget,i/6,spec.storage,w,h,0,spec.channels,spec.type,nullptr);
                img->bindColor(GL_READ_FRAMEBUFFER);
                glCopyTexSubImage2D(faceTarget,i/6,0,0,0,0,w,h);
                img->rendered=false;
            }
            img->dirty=false;
        }
        return combined;
    }
    ~Texture() {
        if(combined) { Current c(*levels[0]->gl); if(c.ok) glDeleteTextures(1,&combined); }
        for(auto *i:levels) release(i);
    }
};
static int blit(Image *src,const Rect *from,Image *dst,const Rect *to,U filter) {
    if(!src || !dst || depth(src->fmt) || depth(dst->fmt)) return bad;
    if(bc(dst->fmt)) {
        if(src->fmt!=dst->fmt || src->w!=dst->w || src->h!=dst->h || from || to || src->cpu.empty()) return bad;
        dst->cpu=src->cpu; dst->dirty=true; return 0;
    }
    Rect a=from?*from:src->bounds(),b=to?*to:dst->bounds();
    if(!src->contains(a) || !dst->contains(b)) return bad;
    Current c(*src->gl); if(!c.ok) return bad;
    glDisable(GL_SCISSOR_TEST);
    src->bindColor(GL_READ_FRAMEBUFFER);
    dst->bindColor(GL_DRAW_FRAMEBUFFER);
    glBlitFramebuffer(a.l,a.t,a.r,a.b,b.l,b.t,b.r,b.b,GL_COLOR_BUFFER_BIT,filter==2?GL_LINEAR:GL_NEAREST);
    dst->written();
    return glGetError()==GL_NO_ERROR?0:bad;
}
struct Buffer : Object {
    GL gl;
    std::vector<Byte> data;
    GLuint id=0;
    bool dirty=true;
    U fmt;
    Buffer(GL g,U n,U f):Object(buffer,this),gl(g),data(n),fmt(f) {}
    ~Buffer() { if(id) { Current c(*gl); if(c.ok) glDeleteBuffers(1,&id); } }
    void bind(GLenum target) {
        if(!id) glGenBuffers(1,&id);
        glBindBuffer(target,id);
        if(dirty) { glBufferData(target,data.size(),data.data(),GL_DYNAMIC_DRAW); dirty=false; }
    }
};
struct Shader : Object {
    GL gl;
    MOJOSHADER_glShader *code;
    Shader(GL g,MOJOSHADER_glShader *s):Object(plain,this),gl(g),code(s) {}
    ~Shader() { Current c(*gl); if(c.ok) MOJOSHADER_glDeleteShader(code); }
};
struct Layout : Object { std::vector<Element> elements; Layout():Object(plain,this){} };
struct Stream { Ref<Buffer> buf; U offset=0,stride=0; };
struct State {
    Ref<Shader> vs,ps;
    Ref<Layout> layout;
    Ref<Buffer> indices;
    Stream streams[16];
    Ref<Texture> textures[16];
    U sampler[16][16]{},rs[256]{};
    Rect clip{};
    View view{};
    State() {
        rs[7]=rs[14]=1; rs[19]=2; rs[20]=1; rs[22]=3; rs[23]=4; rs[168]=15;
        rs[171]=rs[208]=rs[209]=1; rs[207]=2;
        for(auto &s:sampler) s[1]=s[2]=s[5]=s[6]=1;
    }
};
struct Device : Object {
    GL gl;
    State state;
    Ref<Image> rt,z;
    Ref<Image> attachedColor,attachedDepth;
    GLuint drawFbo=0;
    U usedUnits=0;
    U draws=0;
    Device(GL g):Object(device,this),gl(g) {}
    void target(Image *i) {
        rt=i;
        if(i) {state.view={0,0,i->w,i->h,0,1}; state.clip=i->bounds();}
    }
    ~Device() {
        if(drawFbo) { Current c(*gl); if(c.ok) glDeleteFramebuffers(1,&drawFbo); }
    }
    void bindTarget() {
        if(!drawFbo) glGenFramebuffers(1,&drawFbo);
        glBindFramebuffer(GL_DRAW_FRAMEBUFFER,drawFbo);
        GLuint color=rt->gpu(),depthId=z?z->gpu():0;
        if(attachedColor.p!=rt.p) {
            glFramebufferTexture2D(GL_DRAW_FRAMEBUFFER,GL_COLOR_ATTACHMENT0,GL_TEXTURE_2D,color,0);
            attachedColor=rt;
        }
        if(attachedDepth.p!=z.p) {
            glFramebufferTexture2D(GL_DRAW_FRAMEBUFFER,GL_DEPTH_STENCIL_ATTACHMENT,GL_TEXTURE_2D,depthId,0);
            attachedDepth=z;
        }
    }
    int draw(U type,int base,U first,U count,bool indexed);
};
struct Block : Object {
    Device *devicePtr;
    State saved;
    Block(Device *d):Object(block,this),devicePtr(d),saved(d->state) {}
};
struct Event : Object {
    GL gl;
    GLsync fence=nullptr;
    Event(GL g):Object(query,this),gl(g) {}
    ~Event() { if(fence) {Current c(*gl); if(c.ok) glDeleteSync(fence);} }
};

static GLenum factor(U v) {
    static const GLenum values[]={0,GL_ZERO,GL_ONE,GL_SRC_COLOR,GL_ONE_MINUS_SRC_COLOR,
        GL_SRC_ALPHA,GL_ONE_MINUS_SRC_ALPHA,GL_DST_ALPHA,GL_ONE_MINUS_DST_ALPHA,
        GL_DST_COLOR,GL_ONE_MINUS_DST_COLOR,GL_SRC_ALPHA_SATURATE,GL_SRC_ALPHA,
        GL_ONE_MINUS_SRC_ALPHA,GL_CONSTANT_COLOR,GL_ONE_MINUS_CONSTANT_COLOR};
    return v<std::size(values)?values[v]:GL_ONE;
}
static GLenum equation(U v) {
    static const GLenum values[]={GL_FUNC_ADD,GL_FUNC_ADD,GL_FUNC_SUBTRACT,GL_FUNC_REVERSE_SUBTRACT,GL_MIN,GL_MAX};
    return v<std::size(values)?values[v]:GL_FUNC_ADD;
}
static GLenum wrap(U v) { return v==1?GL_REPEAT:v==2?GL_MIRRORED_REPEAT:GL_CLAMP_TO_EDGE; }
static void toggle(GLenum cap,bool on) { if(on) glEnable(cap); else glDisable(cap); }
static void scissor(Rect r) { glScissor(r.l,r.t,r.r-r.l,r.b-r.t); }
static int vertices(U type,U n) {
    if(!n || n>0x1000000) return 0;
    switch(type) {
    case 1:return n; case 2:return n*2; case 3:return n+1;
    case 4:return n*3; case 5:case 6:return n+2; default:return 0;
    }
}
int Device::draw(U type,int base,U first,U count,bool indexed) {
    static const GLenum modes[]={0,GL_POINTS,GL_LINES,GL_LINE_STRIP,GL_TRIANGLES,GL_TRIANGLE_STRIP,GL_TRIANGLE_FAN};
    int n=vertices(type,count);
    auto &s=state;
    if(!n || !rt || !s.vs || !s.ps || !s.layout || (indexed && !s.indices)) {
        static int missing=0;
        if(missing++<6) fprintf(stderr,"SanakaGL: unsupported draw %u, target=%d vs=%d ps=%d layout=%d\n",type,!!rt,!!s.vs,!!s.ps,!!s.layout);
        return bad;
    }
    Current c(*gl); if(!c.ok) return bad;
    MOJOSHADER_glBindShaders(s.vs->code,s.ps->code);
    MOJOSHADER_glShader *vs,*ps;
    MOJOSHADER_glGetBoundShaders(&vs,&ps);
    if(vs!=s.vs->code || ps!=s.ps->code) {
        static int errors=0;
        if(errors++<6) fprintf(stderr,"SanakaGL: link %s\n",MOJOSHADER_glGetError());
        return bad;
    }
    for(const auto &e:s.layout->elements) {
        if(MOJOSHADER_glGetVertexAttribLocation(MOJOSHADER_usage(e.usage),e.index)<0) continue;
        Stream &stream=s.streams[e.stream];
        int64_t offset=int64_t(stream.offset)+e.offset+int64_t(stream.stride)*base;
        if(!stream.buf || offset<0 || uint64_t(offset)>=stream.buf->data.size()) return bad;
        stream.buf->bind(GL_ARRAY_BUFFER);
        U k=e.type;
        auto kind=k<=3?MOJOSHADER_ATTRIBUTE_FLOAT:k==4 || k==5 || k==8?MOJOSHADER_ATTRIBUTE_UBYTE:
            k==11 || k==12?MOJOSHADER_ATTRIBUTE_USHORT:k>=15?MOJOSHADER_ATTRIBUTE_HALF_FLOAT:MOJOSHADER_ATTRIBUTE_SHORT;
        int size=k<=3?k+1:k==6 || k==9 || k==11 || k==15?2:4;
        MOJOSHADER_glSetVertexAttribute(MOJOSHADER_usage(e.usage),e.index,size,kind,
            k==4 || (k>=8 && k<=12),stream.stride,(void*)(uintptr_t)offset);
    }
    MOJOSHADER_glProgramReady();
    auto v=s.view;
    MOJOSHADER_glProgramViewportInfo(v.w,v.h,rt->w,rt->h,1);
    GLint program=0;
    glGetIntegerv(GL_CURRENT_PROGRAM,&program);
    if(v.w && v.h) glUniform2f(glGetUniformLocation(program,"sanakaPixel"),1.f/v.w,1.f/v.h);
    bindTarget();
    glViewport(v.x,v.y,v.w,v.h);
    const auto *rs=s.rs;
    toggle(GL_SCISSOR_TEST,rs[174]); if(rs[174]) scissor(s.clip);
    toggle(GL_DEPTH_TEST,z && rs[7]); glDepthMask(rs[14]!=0);
    if(rs[23]>=1 && rs[23]<=8) glDepthFunc(GL_NEVER+rs[23]-1);
    toggle(GL_CULL_FACE,rs[22]==2 || rs[22]==3);
    glCullFace(rs[22]==2?GL_FRONT:GL_BACK);
    toggle(GL_BLEND,rs[27]);
    if(rs[27]) {
        glBlendFuncSeparate(factor(rs[19]),factor(rs[20]),factor(rs[206]?rs[207]:rs[19]),factor(rs[206]?rs[208]:rs[20]));
        glBlendEquationSeparate(equation(rs[171]),equation(rs[206]?rs[209]:rs[171]));
    }
    glColorMask(rs[168]&1,rs[168]&2,rs[168]&4,rs[168]&8);
    // Uploads outside draw use unit zero. Clear it and any unit that was
    // used by the preceding draw, leaving untouched slots alone.
    U previous=usedUnits|1u;
    usedUnits=0;
    for(U i=0;i<16;i++) {
        if(!s.textures[i] && !(previous&(1u<<i))) continue;
        glActiveTexture(GL_TEXTURE0+i);
        if(!s.textures[i]) {
            glBindTexture(GL_TEXTURE_2D,0);glBindTexture(GL_TEXTURE_3D,0);glBindTexture(GL_TEXTURE_CUBE_MAP,0);continue;
        }
        usedUnits|=1u<<i;
        auto *p=s.sampler[i];
        auto target=s.textures[i]->target;
        glBindTexture(target,s.textures[i]->sample());
        glTexParameteri(target,GL_TEXTURE_MIN_FILTER,p[6]==1?GL_NEAREST:GL_LINEAR);
        glTexParameteri(target,GL_TEXTURE_MAG_FILTER,p[5]==1?GL_NEAREST:GL_LINEAR);
        glTexParameteri(target,GL_TEXTURE_WRAP_S,wrap(p[1]));
        glTexParameteri(target,GL_TEXTURE_WRAP_T,wrap(p[2]));
    }
    glActiveTexture(GL_TEXTURE0);
    if(indexed) {
        auto *ib=s.indices.p;
        U stride=ib->fmt==102?4:2;
        if((uint64_t(first)+n)*stride>ib->data.size()) return bad;
        ib->bind(GL_ELEMENT_ARRAY_BUFFER);
        glDrawElements(modes[type],n,stride==4?GL_UNSIGNED_INT:GL_UNSIGNED_SHORT,(void*)(uintptr_t(first)*stride));
    } else glDrawArrays(modes[type],first,n);
    auto error=glGetError();
    if(error) {
        static int failures=0;
        if(failures++<8) fprintf(stderr,"SanakaGL: draw error %x\n",error);
        return bad;
    }
    rt->written();
    if(++draws==1 || draws==100 || draws==1000) fprintf(stderr,"SanakaGL: %u draws (%ux%u)\n",draws,rt->w,rt->h);
    return 0;
}

static int clear(Device *d,U count,const Rect *rects,U flags,U rgba,float value,U stencil) {
    if(!d->rt || (count && !rects)) return bad;
    Current c(*d->gl); if(!c.ok) return bad;
    d->bindTarget();
    glColorMask(1,1,1,1); glDepthMask(1); glStencilMask(~0u);
    glClearColor(((rgba>>16)&255)/255.f,((rgba>>8)&255)/255.f,(rgba&255)/255.f,(rgba>>24)/255.f);
#ifdef _WIN32
    glClearDepth(value);
#else
    glClearDepthf(value);
#endif
    glClearStencil(stencil);
    U mask=(flags&1?GL_COLOR_BUFFER_BIT:0)|(flags&2?GL_DEPTH_BUFFER_BIT:0)|(flags&4?GL_STENCIL_BUFFER_BIT:0);
    toggle(GL_SCISSOR_TEST,count>0);
    if(!count) glClear(mask);
    for(U i=0;i<count;i++) {scissor(rects[i]);glClear(mask);}
    if(flags&1) d->rt->written();
    return glGetError()==GL_NO_ERROR?0:bad;
}
static int compile(Device *d,const Byte *code,Shader **out,U size) {
    if(!code || size<8 || size%4 || size>1024*1024) return bad;
    Current c(*d->gl); if(!c.ok) return bad;
    auto shader=MOJOSHADER_glCompileShader(code,size,nullptr,0,nullptr,0);
    if(!shader) {
        static int errors=0;
        if(errors++<10) fprintf(stderr,"SanakaGL: shader %u bytes: %s\n",size,MOJOSHADER_glGetError());
        return bad;
    }
    *out=new Shader(d->gl,shader); return 0;
}
static int createBuffer(Device *d,U n,U,U fmt,U,Buffer **out,void*) {
    if(!n || n>128*1024*1024) return bad;
    *out=new Buffer(d->gl,n,fmt); return 0;
}
static int createTarget(Device *d,U w,U h,U fmt,U samples,U,int,Image **out,void*) {
    if(!valid(w,h) || (!color(fmt) && !depth(fmt)) || samples) return bad;
    *out=new Image(d->gl,w,h,fmt); return 0;
}
static int getImage(Image *i,Image **out) {
    *out=i;
    if(!i) return bad;
    retain(i); return 0;
}
static void resources() {
    device.set(24,[](Device *d,U w,U h,U layers,U n,U,U fmt,U,Texture **out,void*){
        if(!valid(w,h) || !layers || layers>2048 || uint64_t(w)*h*layers>16777216 ||
            !(fmt==21 || fmt==22 || fmt==50 || fmt==51 || fmt==28)) return bad;
        *out=new Texture(d->gl,w,h,fmt,n,GL_TEXTURE_3D,layers);return 0;
    });
    device.set(25,[](Device *d,U edge,U n,U,U fmt,U,Texture **out,void*){
        if(!valid(edge,edge) || (!color(fmt) && !bc(fmt))) return bad;
        *out=new Texture(d->gl,edge,edge,fmt,n,GL_TEXTURE_CUBE_MAP);return 0;
    });
    cube.set(18,[](Texture *t,U face,U mip,Image **out){return getImage(t->face(face,mip),out);});
    cube.set(19,[](Texture *t,U face,U mip,Lock *l,Rect *r,U flags){
        Image *img=t->face(face,mip);return img?img->lock(l,r,flags):bad;
    });
    cube.set(20,[](Texture *t,U face,U mip){Image *img=t->face(face,mip);return img?img->unlock():bad;});
    struct Box { int row,slice; void *data; };
    volume.set(19,[](Texture *t,U level,Box *box,void *region,U flags){
        if(level>=t->levels.size() || region) return bad;
        auto *img=t->levels[level]; if(img->locked) return bad;
        box->row=img->w*bytes(img->fmt);box->slice=img->h*box->row;
        img->cpu.resize(box->slice*std::max(1u,t->slices>>level));box->data=img->cpu.data();
        img->locked=true; img->readOnly=flags&0x10;return 0;
    });
    volume.set(20,[](Texture *t,U i){return i<t->levels.size()?t->levels[i]->unlock():bad;});
    device.set(23,[](Device *d,U w,U h,U levels,U,U fmt,U,Texture **out,void*) {
        if(!valid(w,h) || (!color(fmt) && !depth(fmt) && !bc(fmt))) return bad;
        *out=new Texture(d->gl,w,h,fmt,levels); return 0;
    });
    device.set(26,createBuffer); device.set(27,createBuffer);
    device.set(28,createTarget); device.set(29,createTarget);
    device.set(30,[](Device*,Image *src,Rect *r,Image *dst,Point *p){
        if(!src || !dst) return bad;
        auto a=r?*r:src->bounds(); Point b=p?*p:Point{};
        Rect to{b.x,b.y,b.x+a.r-a.l,b.y+a.b-a.t}; return blit(src,r,dst,&to,0);
    });
    device.set(31,[](Device*,Texture *src,Texture *dst){
        if(!src || !dst || src->target!=dst->target || src->levels.size()!=dst->levels.size()) return bad;
        if(src->target!=GL_TEXTURE_2D) {
            if(src->slices!=dst->slices) return bad;
            for(U i=0;i<src->levels.size();i++) {
                Image *a=src->levels[i],*b=dst->levels[i];
                if(a->fmt!=b->fmt || a->w!=b->w || a->h!=b->h) return bad;
                b->cpu=a->cpu; b->dirty=true; b->stale=false;
            }
            return 0;
        }
        for(U i=0;i<src->levels.size();i++) if(blit(src->levels[i],nullptr,dst->levels[i],nullptr,0)) return bad;
        return 0;
    });
    device.set(32,[](Device*,Image *src,Image *dst){return src && dst && dst->read(*src)?0:bad;});
    device.set(34,[](Device*,Image *src,Rect *a,Image *dst,Rect *b,U filter){return blit(src,a,dst,b,filter);});
    device.set(36,[](Device *d,U w,U h,U fmt,U,Image **out,void*){return createTarget(d,w,h,fmt,0,0,0,out,nullptr);});
    device.set(37,[](Device *d,U i,Image *img){if(i) return img?bad:0; d->target(img); return 0;});
    device.set(38,[](Device *d,U i,Image **out){return getImage(i?nullptr:d->rt.p,out);});
    device.set(39,[](Device *d,Image *img){d->z=img; return 0;});
    device.set(40,[](Device *d,Image **out){return getImage(d->z,out);});
    texture.set(14,[](Texture*,U filter){return filter==1 || filter==2?0:unsupported;});
    texture.set(16,[](Texture *t){
        auto *img=t->levels[0];Current c(*img->gl);if(!c.ok) return;
        glBindTexture(GL_TEXTURE_2D,img->gpu());glGenerateMipmap(GL_TEXTURE_2D);
    });
    texture.set(18,[](Texture *t,U i,Image **out){return getImage(i<t->levels.size()?t->levels[i]:nullptr,out);});
    texture.set(19,[](Texture *t,U i,Lock *l,Rect *r,U flags){return i<t->levels.size()?t->levels[i]->lock(l,r,flags):bad;});
    texture.set(20,[](Texture *t,U i){return i<t->levels.size()?t->levels[i]->unlock():bad;});
    surface.set(13,[](Image *i,Lock *l,Rect *r,U flags){return i->lock(l,r,flags);});
    surface.set(14,[](Image *i){return i->unlock();});
    buffer.set(11,[](Buffer *b,U off,U size,void **out,U){
        if(off>=b->data.size() || size>b->data.size()-off) return bad;
        *out=b->data.data()+off; return 0;
    });
    buffer.set(12,[](Buffer *b){b->dirty=true;return 0;});
    device.set(118,[](Device *d,U type,Event **out){
        if(type!=8) return unsupported;
        if(out) *out=new Event(d->gl);
        return 0;
    });
    query.set(6,[](Event *e,U){
        Current c(*e->gl); if(!c.ok) return bad;
        if(e->fence) glDeleteSync(e->fence);
        e->fence=glFenceSync(GL_SYNC_GPU_COMMANDS_COMPLETE,0); glFlush();return e->fence?0:bad;
    });
    query.set(7,[](Event *e,void *data,U size,U flags){
        Current c(*e->gl); if(!c.ok || !e->fence) return bad;
        GLenum result=glClientWaitSync(e->fence,flags?GL_SYNC_FLUSH_COMMANDS_BIT:0,0);
        if(result==GL_WAIT_FAILED) return bad;
        if(result==GL_TIMEOUT_EXPIRED) return 1;
        if(data && size>=4) *static_cast<U*>(data)=1;
        return 0;
    });
}

template<auto Set,typename T> int constants(Device *d,U start,const T *values,U count) {
    if(start>=256 || count>256-start) return bad;
    MOJOSHADER_glMakeContextCurrent(d->gl->mojo);
    Set(start,values,count); return 0;
}
static void pipeline() {
    device.set(41,[](Device*){return 0;}); device.set(42,[](Device*){return 0;});
    device.set(43,clear);
    // Fixed-function state is irrelevant for the programmable DWM pipeline.
    device.set(44,[](Device*,U,void*){return 0;});
    device.set(47,[](Device *d,View *v){d->state.view=*v;return 0;});
    device.set(48,[](Device *d,View *v){*v=d->state.view;return 0;});
    device.set(49,[](Device*,void*){return 0;});
    device.set(51,[](Device*,U,void*){return 0;});
    device.set(53,[](Device*,U,int){return 0;});
    device.set(55,[](Device*,U,void*){return 0;});
    device.set(57,[](Device *d,U i,U v){if(i>=256) return bad;d->state.rs[i]=v;return 0;});
    device.set(59,[](Device *d,U,Block **out){*out=new Block(d);return 0;});
    block.set(5,[](Block *b){b->devicePtr->state=b->saved;return 0;});
    device.set(65,[](Device *d,U i,Texture *t){if(i>=16) return t?bad:0;d->state.textures[i]=t;return 0;});
    device.set(67,[](Device*,U,U,U){return 0;});
    device.set(69,[](Device *d,U i,U k,U v){if(i<16 && k<16) d->state.sampler[i][k]=v;return 0;});
    device.set(75,[](Device *d,Rect *r){d->state.clip=*r;return 0;});
    device.set(76,[](Device *d,Rect *r){*r=d->state.clip;return 0;});
    device.set(81,[](Device *d,U type,U start,U n){return d->draw(type,0,start,n,false);});
    device.set(82,[](Device *d,U type,int base,U,U,U start,U n){return d->draw(type,base,start,n,true);});
    device.set(86,[](Device*,Element *e,Layout **out){
        auto l=std::make_unique<Layout>();
        for(U i=0;i<=64;i++) {
            if(e[i].stream==255) {*out=l.release();return 0;}
            if(e[i].stream>=16 || e[i].usage>=MOJOSHADER_USAGE_TOTAL || e[i].index>=16 || e[i].type>16) break;
            l->elements.push_back(e[i]);
        }
        return bad;
    });
    device.set(87,[](Device *d,Layout *l){d->state.layout=l;return 0;});
    device.set(91,compile); device.set(106,compile);
    device.set(92,[](Device *d,Shader *s){d->state.vs=s;return 0;});
    device.set(107,[](Device *d,Shader *s){d->state.ps=s;return 0;});
    device.set(94,constants<MOJOSHADER_glSetVertexShaderUniformF,float>);
    device.set(96,constants<MOJOSHADER_glSetVertexShaderUniformI,int>);
    device.set(98,constants<MOJOSHADER_glSetVertexShaderUniformB,int>);
    device.set(109,constants<MOJOSHADER_glSetPixelShaderUniformF,float>);
    device.set(111,constants<MOJOSHADER_glSetPixelShaderUniformI,int>);
    device.set(113,constants<MOJOSHADER_glSetPixelShaderUniformB,int>);
    device.set(100,[](Device *d,U i,Buffer *b,U off,U stride){
        if(i>=16) return bad;
        auto &s=d->state.streams[i];s.buf=b;s.offset=off;s.stride=stride;return 0;
    });
    device.set(102,[](Device*,U,U freq){return freq==1?0:unsupported;});
    device.set(104,[](Device *d,Buffer *b){d->state.indices=b;return 0;});
}
static bool setup() {
    api.set(10,[](Root*,U,U,U,U usage,U type,U fmt){
        if(type==4) return !usage && (fmt==21 || fmt==22 || fmt==28 || fmt==50 || fmt==51)?0:unsupported;
        if(type==5) return (!(usage&~1u) && color(fmt)) || (!usage && bc(fmt)) ? 0 : unsupported;
        if(type!=1 && type!=3) return unsupported;
        if(usage&2) return depth(fmt)?0:unsupported;
        if(usage&(0x4000|0x8000|0x100000)) return unsupported;
        if(bc(fmt)) return type==3 && !(usage&(1|0x400|0x40000))?0:unsupported;
        if(depth(fmt)) return type==3 && !usage?0:unsupported;
        if((usage&(0x10000|0x40000)) && fmt!=21 && fmt!=22 && fmt!=23) return unsupported;
        return color(fmt)?0:unsupported;
    });
    api.set(12,[](Root*,U,U,U,U rt,U z){return color(rt) && depth(z)?0:unsupported;});
    api.set(13,[](Root*,U,U,U a,U b){return color(a) && color(b)?0:unsupported;});
    api.set(16,[](Root*,U,U,void*,U,U *params,Device **out){
        auto gl=std::make_shared<Context>();
        if(!gl->init() || !valid(params[0],params[1])) return unsupported;
        auto d=new Device(gl);
        auto image=new Image(gl,params[0],params[1],22);
        d->target(image);release(image);*out=d;return 0;
    });
    resources(); pipeline(); return true;
}
} // namespace

// VMVGA serializes a FIFO pass, but the next pass may run on another
// vCPU. Acquire lazily so empty passes never touch the graphics driver.
extern "C" EXPORT void SanakaGLBatch(void *devicePtr,int begin) {
    auto &ctx=*static_cast<Device*>(devicePtr)->gl;
    if(begin) ++ctx.batches;
    else if(ctx.batches) { --ctx.batches; ctx.detach(); }
}

extern "C" EXPORT void *Direct3DCreate9(uint32_t version) {
    static const bool ready=setup();
    return ready && version==32 ? new Root() : nullptr;
}
