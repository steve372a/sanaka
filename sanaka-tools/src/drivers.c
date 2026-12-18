#define UNICODE
#define _UNICODE
#include <windows.h>
#include <shellapi.h>
#include <newdev.h>
#include "devices.h"

static Devices devices;
static WCHAR path[MAX_PATH],cmd[MAX_PATH+4];
static OSVERSIONINFOW os;
static int install(int k){
    if(!inspectDevices(&devices))return 11;
    if(!devices.model[k])return 10;
    os.dwOSVersionInfoSize=sizeof(os);
    typedef LONG (WINAPI *Version)(OSVERSIONINFOW*);
    Version version=(Version)(void*)GetProcAddress(GetModuleHandleW(L"ntdll.dll"),"RtlGetVersion");
    if(!version||version(&os))return 11;
    DWORD major=os.dwMajorVersion,minor=os.dwMinorVersion,build=os.dwBuildNumber;
    DWORD n=GetModuleFileNameW(NULL,path,MAX_PATH);
    if(!n||n>MAX_PATH-48)return 11;
    while(n&&path[n-1]!=L'\\')--n;
    if(!n)return 11;
    if(k==SVGA&&major==6&&minor==1){
        STARTUPINFOW si={.cb=sizeof(si)};PROCESS_INFORMATION pi;DWORD result=11;
        lstrcpyW(path+n,L"aero.exe");wsprintfW(cmd,L"\"%s\"",path);
        if(!CreateProcessW(path,cmd,NULL,NULL,FALSE,0,NULL,NULL,&si,&pi))return 11;
        WaitForSingleObject(pi.hProcess,INFINITE);GetExitCodeProcess(pi.hProcess,&result);
        CloseHandle(pi.hThread);CloseHandle(pi.hProcess);return result;
    }
    if(devices.ready[k])return 0;
    if(k==SVGA){
        const WCHAR *inf=major==5?(minor?L"xp\\vmx_svga.inf":L"win2k\\vmx_svga.inf"):L"video\\vm3d.inf";
#ifdef _WIN64
        if(major>=10&&build>=19041)inf=L"modern\\vm3d.inf";
#endif
        lstrcpyW(path+n,inf);
    }else{
        if(major==5&&!minor)return 20;
        const WCHAR *group=major==5?(minor==1?L"xp":L"2k3"):major==6?
            (minor==0?L"2k8":minor==1?L"w7":minor==2?L"w8":L"w8.1"):
            build>=22000?L"w11":build>=16299?L"w10":L"early10";
        wsprintfW(path+n,L"net\\%s\\netkvm.inf",group);
    }
    BOOL restart=FALSE;
    if(!UpdateDriverForPlugAndPlayDevicesW(NULL,devices.id[k],path,0,&restart))return 11;
    if(restart)return 3010;
    devices.model[k]=0;
    return inspectDevices(&devices)&&devices.model[k]&&devices.ready[k]?0:11;
}
void WinMainCRTStartup(void){
    int count=0;WCHAR **args=CommandLineToArgvW(GetCommandLineW(),&count);
    ExitProcess(count!=2?11:!lstrcmpiW(args[1],L"/net")?install(VIRTIO):!lstrcmpiW(args[1],L"/video")?install(SVGA):11);
}
