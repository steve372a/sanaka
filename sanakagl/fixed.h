// D3D9 fixed-function subset. The VM's screen and glReadPixels both use
// increasing row numbers. Keep that convention for pretransformed vertices.
struct FixedLight {
    U type;
    float diffuse[4],specular[4],ambient[4],position[3],direction[3],params[7];
};
static_assert(sizeof(FixedLight)==104);
struct FixedState {
    float matrix[3][16]{},diffuse[4]={1,1,1,1};
    FixedLight light[8]{};
    bool enabled[8]{};
    U stage[8][33]{};
    FixedState(){
        for(auto &m:matrix) for(int i=0;i<16;i+=5)m[i]=1;
        stage[0][1]=4; stage[0][2]=2; stage[0][4]=2; stage[0][5]=2;
    }
    int transform(U type,const float *m){
        if(!m)return bad;
        if(type==256 || type==2 || type==3)memcpy(matrix[type==256?0:type-1],m,64);
        return 0;
    }
};
// MojoShader caches program and vertex attribute state. Always put it back,
// including on short draws, so a subsequent DWM draw can reuse its bindings.
struct FixedBinding {
    GLuint instanced[64]{};
    U count=0;
    bool instance(GLuint loc,GLuint divisor){
        if(count>=64)return false;
        glVertexAttribDivisor(loc,divisor);instanced[count++]=loc;
        return true;
    }
    GLint program=0,vao=0,buffer=0;
    bool active=false;
    void save(){
        glGetIntegerv(GL_CURRENT_PROGRAM,&program);
        glGetIntegerv(GL_VERTEX_ARRAY_BINDING,&vao);
        glGetIntegerv(GL_ARRAY_BUFFER_BINDING,&buffer);
        active=true;
    }
    ~FixedBinding(){
        for(U i=0;i<count;i++)glVertexAttribDivisor(instanced[i],0);
        if(active){glUseProgram(program);glBindVertexArray(vao);glBindBuffer(GL_ARRAY_BUFFER,buffer);}
    }
};
struct FixedProgram {
    struct Locations {
        GLint alphaTest,alphaRef,fogMode,fogParams,fogColor;
        GLint windowRect,screen,hasColor,packedColor,material;
        GLint lit,world,view,proj,ambient;
        GLint lightColor,direction,textured,rgbOp,alphaOp;
    } loc{};
    GLuint id=0,vao=0;
    // Only this program owns these uniforms. Switching to a programmable
    // shader or another device does not change their values.
    struct DrawParams {
        U alphaTest,alphaRef,fogMode,fogColor,fog[3],rect[4];
        U screen,color,packed,lit,textured,ops[6];
        float diffuse[4];
    } last{};
    bool valid=false,matricesValid=false;
    float matrices[3][16]{};
    void destroy(){glDeleteVertexArrays(1,&vao);glDeleteProgram(id);id=vao=0;valid=matricesValid=false;}
    bool init(){
#ifdef _WIN32
        const char *version="#version 330 core\n";
#else
        const char *version="#version 300 es\nprecision highp float;\nprecision highp int;\n";
#endif
        const char *vert=R"(
layout(location=0) in vec4 pos;
layout(location=1) in vec4 color;
layout(location=2) in vec2 tex;
layout(location=3) in vec3 normal;
uniform mat4 world,view,proj;
uniform vec4 windowRect,material,ambient,lightColor[8];
uniform vec3 direction[8];
uniform bool screen,lit,hasColor,packedColor;
out vec4 diffuse;
out vec2 uv;
void main(){
    vec4 p;
    if(screen){
        float w=pos.w==0.0?1.0:1.0/pos.w;
        p=vec4((pos.xy-windowRect.xy)*2.0/windowRect.zw-1.0,pos.z,1.0)*w;
    } else {
        p=proj*view*world*pos;
        p.y=-p.y;
    }
    p.z=p.z*2.0-p.w;
    p.xy+=p.w/windowRect.zw;
    gl_Position=p;
    diffuse=hasColor?(packedColor?color.bgra:color):material;
    if(lit){
        vec3 n=normalize(mat3(world)*normal);
        vec3 light=ambient.rgb;
        for(int i=0;i<8;i++)light+=lightColor[i].rgb*max(0.0,dot(n,-direction[i]));
        diffuse.rgb*=clamp(light,0.0,1.0);
    }
    uv=tex;
})";
        const char *frag=R"(
in vec4 diffuse;
in vec2 uv;
uniform sampler2D image0;
uniform bool textured;
uniform ivec3 rgbOp,alphaOp;
uniform int alphaTest,fogMode;
uniform float alphaRef;
uniform vec3 fogColor,fogParams;
out vec4 result;
vec4 arg(int k,vec4 t){
    vec4 a=(k&15)==2?t:diffuse;
    if((k&32)!=0)a=a.aaaa;
    return (k&16)!=0?1.0-a:a;
}
vec4 combine(ivec3 op,vec4 t){
    vec4 a=arg(op.y,t),b=arg(op.z,t);
    if(op.x==2)return a;
    if(op.x==3)return b;
    if(op.x==7)return a+b;
    if(op.x==10)return a-b;
    if(op.x==13)return mix(b,a,t.a);
    if(op.x>=4 && op.x<=6)return a*b*float(1<<(op.x-4));
    return diffuse;
}
void main(){
    result=diffuse;
    if(textured){vec4 t=texture(image0,uv);result=vec4(combine(rgbOp,t).rgb,combine(alphaOp,t).a);}
    float a=floor(clamp(result.a,0.0,1.0)*255.0+0.5);
    if(alphaTest==1 || (alphaTest==2 && a>=alphaRef) || (alphaTest==3 && a!=alphaRef) ||
        (alphaTest==4 && a>alphaRef) || (alphaTest==5 && a<=alphaRef) ||
        (alphaTest==6 && a==alphaRef) || (alphaTest==7 && a<alphaRef))discard;
    if(fogMode>0){
        float z=gl_FragCoord.z,d=fogParams.z*z;
        float f=fogMode==1?exp(-d):fogMode==2?exp(-d*d):
            (fogParams.y-z)/max(0.000001,fogParams.y-fogParams.x);
        result.rgb=mix(fogColor,result.rgb,clamp(f,0.0,1.0));
    }
})";
        id=glCreateProgram();
        for(auto text:{vert,frag}){
            GLuint shader=glCreateShader(text==vert?GL_VERTEX_SHADER:GL_FRAGMENT_SHADER);
            const char *parts[]={version,text};
            glShaderSource(shader,2,parts,nullptr);glCompileShader(shader);
            GLint ok=0;glGetShaderiv(shader,GL_COMPILE_STATUS,&ok);
            if(!ok){char log[512]={};glGetShaderInfoLog(shader,sizeof(log),nullptr,log);
                fprintf(stderr,"SanakaGL fixed shader: %s\n",log);glDeleteShader(shader);destroy();return false;}
            glAttachShader(id,shader);glDeleteShader(shader);
        }
        glLinkProgram(id);GLint ok=0;glGetProgramiv(id,GL_LINK_STATUS,&ok);
        if(!ok){char log[512]={};glGetProgramInfoLog(id,sizeof(log),nullptr,log);
            fprintf(stderr,"SanakaGL fixed link: %s\n",log);destroy();return false;}
        loc.alphaTest=glGetUniformLocation(id,"alphaTest");
        loc.alphaRef=glGetUniformLocation(id,"alphaRef");
        loc.fogMode=glGetUniformLocation(id,"fogMode");
        loc.fogParams=glGetUniformLocation(id,"fogParams");
        loc.fogColor=glGetUniformLocation(id,"fogColor");
        loc.windowRect=glGetUniformLocation(id,"windowRect");
        loc.screen=glGetUniformLocation(id,"screen");
        loc.hasColor=glGetUniformLocation(id,"hasColor");
        loc.packedColor=glGetUniformLocation(id,"packedColor");
        loc.material=glGetUniformLocation(id,"material");
        loc.lit=glGetUniformLocation(id,"lit");
        loc.world=glGetUniformLocation(id,"world");
        loc.view=glGetUniformLocation(id,"view");
        loc.proj=glGetUniformLocation(id,"proj");
        loc.ambient=glGetUniformLocation(id,"ambient");
        loc.lightColor=glGetUniformLocation(id,"lightColor[0]");
        loc.direction=glGetUniformLocation(id,"direction[0]");
        loc.textured=glGetUniformLocation(id,"textured");
        loc.rgbOp=glGetUniformLocation(id,"rgbOp");
        loc.alphaOp=glGetUniformLocation(id,"alphaOp");
        glGenVertexArrays(1,&vao);return true;
    }
    template<class S> bool bind(S& s,int base,FixedBinding& restore){
        if(!id && !init())return false;
        restore.save();glUseProgram(id);glBindVertexArray(vao);
        for(int i=0;i<4;i++)glDisableVertexAttribArray(i);
        bool pos=false,screen=false,color=false,packed=false,tex=false,normal=false;
        for(const auto &e:s.layout->elements){
            if(e.index)continue;
            int loc=e.usage==0 || e.usage==9?0:e.usage==10?1:e.usage==5?2:e.usage==3?3:-1;
            if(loc<0)continue;
            auto &st=s.streams[e.stream];
            int64_t off=int64_t(st.offset)+e.offset+int64_t(st.divisor()?0:base)*st.stride;
            if(!st.buf || off<0 || uint64_t(off)>=st.buf->data.size() || st.stride>2048)return false;
            if(e.type>5 && e.type!=8)return false;
            st.buf->bind(GL_ARRAY_BUFFER);glEnableVertexAttribArray(loc);
            if(st.divisor() && !restore.instance(loc,st.divisor()))return false;
            glVertexAttribPointer(loc,e.type<4?e.type+1:4,e.type<4?GL_FLOAT:GL_UNSIGNED_BYTE,
                e.type==4 || e.type==8,st.stride,(void*)(uintptr_t)off);
            if(loc==0){pos=true;screen=e.usage==9;}
            if(loc==1){color=true;packed=e.type==4;}
            if(loc==2)tex=true;
            if(loc==3)normal=true;
        }
        if(!pos)return false;
        const auto &f=s.fixed;
        auto v=s.view;
        const auto *t=f.stage[0];
        DrawParams p{s.rs[15]?s.rs[25]:0,s.rs[24]&255,s.rs[28]?s.rs[35]:0,s.rs[34],
            {s.rs[36],s.rs[37],s.rs[38]},{v.x,v.y,v.w,v.h},screen,color,packed,
            !screen && normal && s.rs[137],tex && s.textures[0] && s.textures[0]->target==GL_TEXTURE_2D && t[1]!=1,
            {t[1],t[2],t[3],t[4],t[5],t[6]}, {}};
        memcpy(p.diffuse,f.diffuse,sizeof(p.diffuse));
        if(!valid || memcmp(&last,&p,sizeof(p))){
            glUniform1i(loc.alphaTest,p.alphaTest);glUniform1f(loc.alphaRef,p.alphaRef);
            glUniform1i(loc.fogMode,p.fogMode);
            if(p.fogMode){
                U c=p.fogColor;float params[3];memcpy(params,p.fog,sizeof(params));
                glUniform3fv(loc.fogParams,1,params);
                glUniform3f(loc.fogColor,((c>>16)&255)/255.f,((c>>8)&255)/255.f,(c&255)/255.f);
            }
            glUniform4f(loc.windowRect,v.x,v.y,v.w,v.h);
            glUniform1i(loc.screen,screen);glUniform1i(loc.hasColor,color);glUniform1i(loc.packedColor,packed);
            glUniform4fv(loc.material,1,p.diffuse);glUniform1i(loc.lit,p.lit);
            glUniform1i(loc.textured,p.textured);
            glUniform3i(loc.rgbOp,t[1],t[2],t[3]);glUniform3i(loc.alphaOp,t[4],t[5],t[6]);
            last=p;valid=true;
        }
        if(!screen && (!matricesValid || memcmp(matrices,f.matrix,sizeof(matrices)))){
            glUniformMatrix4fv(loc.world,1,GL_FALSE,f.matrix[0]);
            glUniformMatrix4fv(loc.view,1,GL_FALSE,f.matrix[1]);
            glUniformMatrix4fv(loc.proj,1,GL_FALSE,f.matrix[2]);
            memcpy(matrices,f.matrix,sizeof(matrices));matricesValid=true;
        }
        if(p.lit){
            U a=s.rs[139];glUniform4f(loc.ambient,((a>>16)&255)/255.f,((a>>8)&255)/255.f,(a&255)/255.f,1);
            float colors[8][4]{},dirs[8][3]{};
            for(int i=0;i<8;i++)if(f.enabled[i] && f.light[i].type==3){
                memcpy(colors[i],f.light[i].diffuse,16);memcpy(dirs[i],f.light[i].direction,12);
            }
            glUniform4fv(loc.lightColor,8,colors[0]);glUniform3fv(loc.direction,8,dirs[0]);
        }
        return true;
    }
};
