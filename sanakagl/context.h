// A hidden GL drawable for VMVGA. The VM's console owns presentation.
#pragma once
#include <cstdio>
#ifdef _WIN32
#define WIN32_LEAN_AND_MEAN
#ifndef NOMINMAX
#define NOMINMAX 1
#endif
#include <windows.h>
#include <epoxy/gl.h>
#include <epoxy/wgl.h>
#define EXPORT __declspec(dllexport)
#else
#include <EGL/egl.h>
#include <GLES3/gl3.h>
#include <dlfcn.h>
#define EXPORT __attribute__((visibility("default")))
#endif
#include <mojoshader.h>

struct Context {
    MOJOSHADER_glContext *mojo = nullptr;
    unsigned batches=0,users=0;
    bool current=false;
    bool acquire() {
        if(current) return true;
        if(!make(true)) return false;
        MOJOSHADER_glMakeContextCurrent(mojo);
        current=true;
        return true;
    }
    void detach() {
        if(current && !batches && !users) {
            make(false);
            current=false;
        }
    }
#ifdef _WIN32
    HWND window = nullptr;
    HDC dc = nullptr;
    HGLRC gl = nullptr;
    static void *lookup(const char *name, void *) {
        auto fn = wglGetProcAddress(name);
        if ((uintptr_t)fn <= 3 || (intptr_t)fn == -1)
            fn = GetProcAddress(GetModuleHandleW(L"opengl32.dll"),name);
        return (void*)fn;
    }
    bool make(bool bind) { return wglMakeCurrent(bind ? dc : nullptr, bind ? gl : nullptr); }
    bool init() {
        // Load the system OpenGL client even if the import library was stripped.
        if (!LoadLibraryExW(L"opengl32.dll",nullptr,LOAD_LIBRARY_SEARCH_SYSTEM32)) return false;
        window = CreateWindowExW(0,L"STATIC",L"SanakaGL",WS_POPUP,0,0,1,1,nullptr,nullptr,nullptr,nullptr);
        if (!window || !(dc=GetDC(window))) return false;
        PIXELFORMATDESCRIPTOR p{};
        p.nSize=sizeof(p); p.nVersion=1; p.dwFlags=PFD_DRAW_TO_WINDOW|PFD_SUPPORT_OPENGL;
        p.iPixelType=PFD_TYPE_RGBA; p.cColorBits=32;
        if (!SetPixelFormat(dc,ChoosePixelFormat(dc,&p),&p) || !(gl=wglCreateContext(dc)) || !make(true)) return false;
        const char *profile = MOJOSHADER_PROFILE_GLSL120;
        bool available = epoxy_gl_version() >= 33;
#else
    EGLDisplay display = EGL_NO_DISPLAY;
    EGLContext gl = EGL_NO_CONTEXT;
    EGLSurface surface = EGL_NO_SURFACE;
    static void *lookup(const char *name, void *) {
        void *fn = dlsym(RTLD_DEFAULT,name);
        return fn ? fn : (void*)eglGetProcAddress(name);
    }
    bool make(bool bind) {
        auto s = bind ? surface : EGL_NO_SURFACE;
        return eglMakeCurrent(display,s,s,bind ? gl : EGL_NO_CONTEXT);
    }
    bool init() {
        display=eglGetDisplay(EGL_DEFAULT_DISPLAY);
        if (!eglInitialize(display,nullptr,nullptr)) return false;
        EGLint cfg[]={EGL_SURFACE_TYPE,EGL_PBUFFER_BIT,EGL_RENDERABLE_TYPE,EGL_OPENGL_ES3_BIT,
            EGL_RED_SIZE,8,EGL_GREEN_SIZE,8,EGL_BLUE_SIZE,8,EGL_NONE};
        EGLint size[]={EGL_WIDTH,1,EGL_HEIGHT,1,EGL_NONE};
        EGLint version[]={EGL_CONTEXT_CLIENT_VERSION,3,EGL_NONE};
        EGLConfig config; EGLint count=0;
        if (!eglChooseConfig(display,cfg,&config,1,&count) || !count) return false;
        surface=eglCreatePbufferSurface(display,config,size);
        gl=eglCreateContext(display,config,EGL_NO_CONTEXT,version);
        if (!surface || !gl || !make(true)) return false;
        const char *profile=MOJOSHADER_PROFILE_GLSLES3;
        bool available=true;
#endif
        fprintf(stderr,"SanakaGL: %s / %s\n",glGetString(GL_RENDERER),glGetString(GL_VERSION));
        if (available) mojo=MOJOSHADER_glCreateContext(profile,lookup,nullptr,nullptr,nullptr,nullptr);
        if (!mojo) fprintf(stderr,"SanakaGL: shader initialization failed %s\n",MOJOSHADER_glGetError());
        make(false);
        return mojo != nullptr;
    }
    ~Context() {
        if (mojo && make(true)) {
            MOJOSHADER_glMakeContextCurrent(mojo);
            MOJOSHADER_glDestroyContext(mojo);
            MOJOSHADER_glMakeContextCurrent(nullptr);
            make(false);
        }
#ifdef _WIN32
        if (gl) wglDeleteContext(gl);
        if (dc) ReleaseDC(window,dc);
        if (window) DestroyWindow(window);
#else
        if (gl) eglDestroyContext(display,gl);
        if (surface) eglDestroySurface(display,surface);
        if (display) eglTerminate(display);
#endif
    }
};

// VMVGA serializes its calls but can run them on different vCPU threads.
struct Current {
    Context &ctx;
    bool ok;
    explicit Current(Context &c):ctx(c),ok(c.acquire()) { if(ok) ++ctx.users; }
    ~Current() { if (ok) { --ctx.users; ctx.detach(); } }
};
