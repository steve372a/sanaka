/* Native x86/x64 helper for Windows 7. No CRT dependency on unpatched SP1. */
#define WINVER 0x0601
#define _WIN32_WINNT 0x0601
#define UNICODE
#define _UNICODE
#include <windows.h>
#include <setupapi.h>
#include <newdev.h>
#include <dwmapi.h>
#include <shellapi.h>
#include <shlobj.h>
#include <cfgmgr32.h>

#define ID L"PCI\\VEN_15AD&DEV_0405&SUBSYS_040515AD&REV_00"
#define ONCE L"Software\\Microsoft\\Windows\\CurrentVersion\\RunOnce"
#define NAME L"SanakaAero"
enum { READY=0, SKIP=10, DRIVER_ERROR=11, SERVICES_ERROR=12, BASIC=13, DEFER_ERROR=14, HANDOFF=15, RESTART=3010 };
static WCHAR folder[MAX_PATH], logpath[MAX_PATH];
static void record(const WCHAR *step,DWORD code) {
    WCHAR line[160];
    HANDLE log=CreateFileW(logpath,FILE_APPEND_DATA,FILE_SHARE_READ,NULL,OPEN_ALWAYS,0,NULL);
    if(log!=INVALID_HANDLE_VALUE){
        DWORD written;
        int n=wsprintfW(line,L"%s  0x%08lx\r\n",step,code);
        WriteFile(log,line,n*sizeof(WCHAR),&written,NULL);
        CloseHandle(log);
    }
}

/* Match the actual card, even with the generic VGA driver. Do not replace a working WDDM driver. */
static int adapter(void){
    HDEVINFO list=SetupDiGetClassDevsW(NULL,L"PCI",NULL,DIGCF_PRESENT|DIGCF_ALLCLASSES);
    SP_DEVINFO_DATA dev={.cbSize=sizeof(dev)};
    WCHAR ids[1024],service[128];
    int state=0;
    if(list==INVALID_HANDLE_VALUE)return -1;
    for(DWORD i=0;SetupDiEnumDeviceInfo(list,i,&dev);i++){
        DWORD type;
        if(!SetupDiGetDeviceRegistryPropertyW(list,&dev,SPDRP_HARDWAREID,&type,(BYTE*)ids,sizeof(ids),NULL) || type!=REG_MULTI_SZ)continue;
        ids[1022]=ids[1023]=0;
        if(lstrcmpiW(ids,ID))continue;
        state=1;
        ULONG flags,problem;
        if(SetupDiGetDeviceRegistryPropertyW(list,&dev,SPDRP_SERVICE,NULL,(BYTE*)service,sizeof(service),NULL) &&
           !lstrcmpiW(service,L"vm3dmp") && CM_Get_DevNode_Status(&flags,&problem,dev.DevInst,0)==CR_SUCCESS &&
           (flags&DN_STARTED) && !(flags&DN_HAS_PROBLEM))state=2;
        break;
    }
    SetupDiDestroyDeviceInfoList(list);
    return state;
}

static BOOL start_service(const WCHAR *name){
    SC_HANDLE manager=OpenSCManagerW(NULL,NULL,SC_MANAGER_CONNECT);
    if(!manager)return FALSE;
    SC_HANDLE svc=OpenServiceW(manager,name,SERVICE_QUERY_STATUS|SERVICE_START|SERVICE_CHANGE_CONFIG);
    CloseServiceHandle(manager);
    if(!svc){record(name,GetLastError());return FALSE;}
    SERVICE_STATUS status;
    BOOL ok=FALSE;
    for(int i=0;i<100;i++){
        if(!QueryServiceStatus(svc,&status))break;
        if(status.dwCurrentState==SERVICE_RUNNING){ok=TRUE;break;}
        if(status.dwCurrentState==SERVICE_STOPPED && !StartServiceW(svc,0,NULL)){
            DWORD err=GetLastError();
            if(err==ERROR_SERVICE_DISABLED && ChangeServiceConfigW(svc,SERVICE_NO_CHANGE,SERVICE_AUTO_START,
                SERVICE_NO_CHANGE,NULL,NULL,NULL,NULL,NULL,NULL,NULL))continue;
            if(err!=ERROR_SERVICE_ALREADY_RUNNING)break;
        }
        Sleep(200);
    }
    record(name,ok?0:GetLastError());
    CloseServiceHandle(svc);
    return ok;
}
static BOOL composition(void){
    BOOL enabled=FALSE;
    return SUCCEEDED(DwmIsCompositionEnabled(&enabled)) && enabled;
}
static void assess(void){
    WCHAR path[MAX_PATH],args[]=L"winsat.exe dwm";
    STARTUPINFOW si={.cb=sizeof(si)};
    PROCESS_INFORMATION pi;
    UINT n=GetSystemDirectoryW(path,MAX_PATH);
    if(!n || n>=MAX_PATH-16)return;
    lstrcatW(path,L"\\WinSAT.exe");
    if(!CreateProcessW(path,args,NULL,NULL,FALSE,CREATE_NO_WINDOW,NULL,NULL,&si,&pi)){
        record(L"WinSAT start",GetLastError());return;
    }
    DWORD result=WAIT_TIMEOUT;
    if(WaitForSingleObject(pi.hProcess,180000)==WAIT_OBJECT_0)GetExitCodeProcess(pi.hProcess,&result);
    record(L"WinSAT dwm",result);
    CloseHandle(pi.hThread);CloseHandle(pi.hProcess);
}
static int enable_aero(BOOL resume){
    int state=adapter();
    record(L"SVGA device state",state);
    if(state<0)return DRIVER_ERROR;
    if(!state)return SKIP;
    if(state!=2 && !resume){
        WCHAR inf[MAX_PATH]; BOOL reboot=FALSE;
        lstrcpyW(inf,folder);lstrcatW(inf,L"video\\vm3d.inf");
        if(!UpdateDriverForPlugAndPlayDevicesW(NULL,ID,inf,0,&reboot)){
            DWORD error=GetLastError();record(L"Install WDDM",error);
            if(error!=ERROR_NO_MORE_ITEMS || adapter()!=2)return DRIVER_ERROR;
        }else record(L"Installed WDDM",0);
        if(reboot || adapter()!=2)return RESTART;
    }
    if(resume && state!=2)return DRIVER_ERROR;
    if(composition())return READY;
    HIGHCONTRASTW hc={.cbSize=sizeof(hc)};
    if(SystemParametersInfoW(SPI_GETHIGHCONTRAST,sizeof(hc),&hc,0) && (hc.dwFlags&HCF_HIGHCONTRASTON))return BASIC;
    /* The first sign-in may be unelevated. Let Windows request consent for WinSAT only if needed. */
    if(resume && !IsUserAnAdmin()){
        WCHAR app[MAX_PATH];
        lstrcpyW(app,folder);lstrcatW(app,L"aero.exe");
        if((INT_PTR)ShellExecuteW(NULL,L"runas",app,L"/finish",folder,SW_SHOWNORMAL)>32)return HANDOFF;
        return BASIC;
    }
    {
        if(!start_service(L"Themes") || !start_service(L"UxSms"))return SERVICES_ERROR;
        assess();
    }
    if(composition())return READY;
    WCHAR path[MAX_PATH];
    UINT n=GetWindowsDirectoryW(path,MAX_PATH);
    if(!n || n>=MAX_PATH-40)return BASIC;
    lstrcatW(path,L"\\Resources\\Themes\\aero.theme");
    if(GetFileAttributesW(path)!=INVALID_FILE_ATTRIBUTES){
        HINSTANCE r=ShellExecuteW(NULL,L"open",path,NULL,NULL,SW_SHOWNORMAL);
        if((INT_PTR)r<=32)record(L"Apply Aero theme",(DWORD)(INT_PTR)r);
    }
    record(L"DwmEnableComposition",DwmEnableComposition(DWM_EC_ENABLECOMPOSITION));
    for(int i=0;i<80;i++){
        Sleep(250);
        if(composition())return READY;
    }
    return BASIC;
}
static BOOL schedule(void){
    HKEY k;
    WCHAR cmd[MAX_PATH+30];
    int n=wsprintfW(cmd,L"\"%saero.exe\" /resume",folder);
    if(n>=260 || RegCreateKeyExW(HKEY_CURRENT_USER,ONCE,0,NULL,0,KEY_SET_VALUE,NULL,&k,NULL)!=ERROR_SUCCESS)return FALSE;
    LONG result=RegSetValueExW(k,NAME,0,REG_SZ,(BYTE*)cmd,(n+1)*sizeof(WCHAR));
    RegCloseKey(k);return result==ERROR_SUCCESS;
}
static int run(void){
    OSVERSIONINFOEXW os={.dwOSVersionInfoSize=sizeof(os)};
    if(!GetVersionExW((OSVERSIONINFOW*)&os) || os.dwMajorVersion!=6 || os.dwMinorVersion!=1 || os.wProductType!=VER_NT_WORKSTATION)return SKIP;
    DWORD n=GetModuleFileNameW(NULL,folder,MAX_PATH);
    if(!n || n>=MAX_PATH-32)return DRIVER_ERROR;
    while(n && folder[n-1]!=L'\\')n--;
    folder[n]=0;
    lstrcpyW(logpath,folder);lstrcatW(logpath,L"aero.log");
    int argc=0;
    WCHAR **argv=CommandLineToArgvW(GetCommandLineW(),&argc);
    if(argv && argc==2 && !lstrcmpiW(argv[1],L"/check")){
        LocalFree(argv);
        int state=adapter();
        return state==2?READY:state==0?SKIP:DRIVER_ERROR;
    }
    BOOL resume=argv && argc==2 && !lstrcmpiW(argv[1],L"/resume");
    BOOL finish=argv && argc==2 && !lstrcmpiW(argv[1],L"/finish");
    if(argv)LocalFree(argv);
    if(finish && !IsUserAnAdmin())return SERVICES_ERROR;
    if(resume)Sleep(4000);
    int result=enable_aero(resume || finish);
    if(result==RESTART){
        if(!start_service(L"Themes") || !start_service(L"UxSms"))record(L"Check services after restart",1);
        if(!schedule())result=DEFER_ERROR;
    }
    record(L"Aero result",result);
    if((resume || finish) && result!=READY && result!=SKIP && result!=HANDOFF){
        MessageBoxW(NULL,PRIMARYLANGID(GetUserDefaultUILanguage())==LANG_CHINESE ?
            L"桌面合成未开启。请确认已选择 VMware SVGA 3D，再运行一次增强光盘中的 setup.exe。" :
            L"Desktop composition is off. Check VMware SVGA 3D and run setup.exe again.",L"Sanaka Tools",MB_ICONWARNING);
    }
    return result;
}
void WinMainCRTStartup(void){ExitProcess(run());}
