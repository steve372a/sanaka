// Isolated Win7 desktop with no Explorer, Notepad or Calculator windows open.
#define _WIN32_WINNT 0x0601
#include <windows.h>
#include <shlobj.h>
#include <exdisp.h>
#include <shlguid.h>
#include <dwmapi.h>
#include <cstdio>

static HANDLE serial;
static LARGE_INTEGER frequency;
static IShellWindows *shell;
static LONGLONG us() {
    LARGE_INTEGER t;
    QueryPerformanceCounter(&t);
    return (LONGLONG)(t.QuadPart * 1000000.0 / frequency.QuadPart);
}
static void report(const char *event,int pass,int app,int elapsed,int count) {
    char msg[100]; DWORD n;
    int size=snprintf(msg,sizeof msg,"UI %s %d %d %d %d\r\n",event,pass,app,elapsed,count);
    WriteFile(serial,msg,size,&n,NULL);
}
static int drives(HWND window) {
    long count=0;
    shell->get_Count(&count);
    for(long i=0;i<count;i++) {
        VARIANT v={}; v.vt=VT_I4; v.lVal=i;
        IDispatch *disp=nullptr;
        if(FAILED(shell->Item(v,&disp)) || !disp) continue;
        IWebBrowser2 *web=nullptr; IServiceProvider *svc=nullptr;
        IShellBrowser *browser=nullptr; IShellView *view=nullptr; IFolderView *folder=nullptr;
        SHANDLE_PTR h=0; int items=0;
        if(SUCCEEDED(disp->QueryInterface(IID_PPV_ARGS(&web))) &&
           SUCCEEDED(web->get_HWND(&h)) && HWND(h)==window &&
           SUCCEEDED(web->QueryInterface(IID_PPV_ARGS(&svc))) &&
           SUCCEEDED(svc->QueryService(SID_STopLevelBrowser,IID_PPV_ARGS(&browser))) &&
           SUCCEEDED(browser->QueryActiveShellView(&view)) &&
           SUCCEEDED(view->QueryInterface(IID_PPV_ARGS(&folder)))) {
            if(FAILED(folder->ItemCount(SVGIO_ALLVIEW,&items))) items=0;
        }
        if(folder) folder->Release();
        if(view) view->Release();
        if(browser) browser->Release();
        if(svc) svc->Release();
        if(web) web->Release();
        disp->Release();
        if(items>0) return items;
    }
    return 0;
}
static bool launch(int pass,int app) {
    static const char *classes[]={"CabinetWClass","Notepad","CalcFrame"};
    const char *cls=classes[app];
    if(FindWindowA(cls,NULL)) return false;
    report("START",pass,app,0,0);
    LONGLONG start=us();
    if(!app) {
        keybd_event(VK_LWIN,0,0,0); keybd_event('E',0,0,0);
        keybd_event('E',0,KEYEVENTF_KEYUP,0); keybd_event(VK_LWIN,0,KEYEVENTF_KEYUP,0);
    } else if(WinExec(app==1?"notepad.exe":"calc.exe",SW_SHOWNORMAL)<=31) return false;
    HWND w=nullptr; int count=0;
    do {
        Sleep(15);
        w=FindWindowA(cls,NULL);
        if(!w || !IsWindowVisible(w) || !IsWindowEnabled(w)) continue;
        DWORD_PTR reply;
        if(!SendMessageTimeout(w,WM_NULL,0,0,SMTO_ABORTIFHUNG,200,&reply)) continue;
        if(!app) count=drives(w);
        else if(app==1) count=!!FindWindowExA(w,NULL,"Edit",NULL);
        else count=!!GetWindow(w,GW_CHILD);
        if(count>0) break;
    } while(us()-start<20000000);
    if(!count) return false;
    DwmFlush();
    report("READY",pass,app,(int)(us()-start),count);
    Sleep(pass==0?1500:330);
    PostMessage(w,WM_CLOSE,0,0);
    for(int i=0;i<200 && IsWindow(w);i++) Sleep(25);
    Sleep(240);
    return !IsWindow(w);
}
int WINAPI WinMain(HINSTANCE,HINSTANCE,LPSTR,int) {
    serial=CreateFileA("COM1",GENERIC_WRITE,0,NULL,OPEN_EXISTING,0,NULL);
    if(serial==INVALID_HANDLE_VALUE) return 1;
    DCB d={}; d.DCBlength=sizeof d; GetCommState(serial,&d);
    d.BaudRate=115200; d.ByteSize=8; d.Parity=NOPARITY; d.StopBits=ONESTOPBIT; SetCommState(serial,&d);
    QueryPerformanceFrequency(&frequency);
    BOOL aero=FALSE; DwmIsCompositionEnabled(&aero);
    report("BEGIN",0,0,0,aero);
    if(FAILED(CoInitialize(NULL)) || FAILED(CoCreateInstance(CLSID_ShellWindows,NULL,CLSCTX_ALL,IID_PPV_ARGS(&shell)))) {
        report("FAIL",0,0,0,-1); return 2;
    }
    for(int p=0;p<4;p++) for(int a=0;a<3;a++) if(!launch(p,a)) {
        report("FAIL",p,a,0,0); return 3;
    }
    shell->Release(); CoUninitialize();
    report("DONE",0,0,0,aero); CloseHandle(serial); return 0;
}
