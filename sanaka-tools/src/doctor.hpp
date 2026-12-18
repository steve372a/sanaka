#include "devices.h"
static const WCHAR *doctorPath=L"Software\\Sanaka\\Doctor";
static bool automaticDrivers(bool toggle=false){
    HKEY key;DWORD enabled=1,size=sizeof(enabled);
    if(RegCreateKeyExW(HKEY_CURRENT_USER,doctorPath,0,NULL,0,KEY_READ|KEY_WRITE,NULL,&key,NULL))return false;
    RegQueryValueExW(key,L"CheckAtBoot",NULL,NULL,(BYTE*)&enabled,&size);
    if(toggle){enabled=!enabled;RegSetValueExW(key,L"CheckAtBoot",0,REG_DWORD,(BYTE*)&enabled,sizeof(enabled));}
    RegCloseKey(key);return enabled!=0;
}
// SystemTimeOfDayInformation begins with the boot time on NT 5 and later.
static bool checkedThisBoot(HKEY key,bool mark){
    typedef LONG(WINAPI *Query)(ULONG,void*,ULONG,ULONG*);
    Query query=(Query)GetProcAddress(GetModuleHandleW(L"ntdll.dll"),"NtQuerySystemInformation");
    LARGE_INTEGER times[6]={},last={};DWORD size=sizeof(last);
    if(!query||query(3,times,sizeof(times),NULL)<0||!times[0].QuadPart)return false;
    if(mark)RegSetValueExW(key,L"LastBoot",0,REG_BINARY,(BYTE*)times,sizeof(last));
    return !RegQueryValueExW(key,L"LastBoot",NULL,NULL,(BYTE*)&last,&size)&&last.QuadPart==times[0].QuadPart;
}
static void doctor(bool baseline,bool manual){
    Devices dev={};HKEY key;
    if(!manual&&!baseline&&!automaticDrivers())return;
    if(RegCreateKeyExW(HKEY_CURRENT_USER,doctorPath,0,NULL,0,KEY_READ|KEY_WRITE,NULL,&key,NULL))return;
    if((!manual&&!baseline&&checkedThisBoot(key,false))||!inspectDevices(&dev)){RegCloseKey(key);return;}
    checkedThisBoot(key,true);
    bool offered=false;
    for(int k=0;k<2;k++){
        const WCHAR *value=k?L"Network":L"Display";DWORD prior=0,size=sizeof(prior),type;
        bool changed=RegQueryValueExW(key,value,NULL,&type,(BYTE*)&prior,&size)==ERROR_SUCCESS&&type==REG_DWORD&&prior!=dev.model[k];
        RegSetValueExW(key,value,0,REG_DWORD,(BYTE*)&dev.model[k],sizeof(DWORD));
        if(baseline||!dev.model[k]||dev.ready[k])continue;
        offered=true;
        if(k&&LOWORD(GetVersion())==5){
            MessageBoxW(tray,L"Windows 2000 没有匹配的 NetKVM 驱动。请关机后改用 RTL8139 网卡。",L"Sanaka Doctor",MB_ICONINFORMATION);continue;
        }
        MSGBOXPARAMSW box={};box.cbSize=sizeof(box);box.hwndOwner=tray;box.hInstance=GetModuleHandleW(NULL);
        box.lpszCaption=L"Sanaka Doctor";box.lpszIcon=MAKEINTRESOURCEW(1);box.dwStyle=MB_YESNO|MB_USERICON|MB_SETFOREGROUND;
        box.lpszText=k?L"检测到网卡已经更改为 VirtIO Net，Sanaka 增强功能可为你安装该网卡的驱动软件，要安装吗？":
            L"检测到显卡已经更改为 VMware SVGA 3D，Sanaka 增强功能可为你安装该显卡的驱动软件，要安装吗？";
        if(!changed)box.lpszText=k?L"VirtIO Net 驱动尚未就绪，要安装该网卡的驱动软件吗？":L"VMware SVGA 3D 驱动尚未就绪，要安装该显卡的驱动软件吗？";
        if(MessageBoxIndirectW(&box)!=IDYES)continue;
        WCHAR path[MAX_PATH];GetModuleFileNameW(NULL,path,MAX_PATH);
        wstring exe=wstring(path).substr(0,wstring(path).find_last_of(L'\\')+1)+L"drivers.exe";
        SHELLEXECUTEINFOW run={};run.cbSize=sizeof(run);run.fMask=SEE_MASK_NOCLOSEPROCESS;run.hwnd=tray;
        run.lpVerb=LOBYTE(GetVersion())>=6?L"runas":L"open";run.lpFile=exe.c_str();run.lpParameters=k?L"/net":L"/video";run.nShow=SW_NORMAL;
        DWORD code=11;
        if(ShellExecuteExW(&run)&&run.hProcess){
            while(MsgWaitForMultipleObjects(1,&run.hProcess,FALSE,INFINITE,QS_PAINT)==WAIT_OBJECT_0+1){
                MSG m;while(PeekMessageW(&m,NULL,WM_PAINT,WM_PAINT,PM_REMOVE))DispatchMessageW(&m);
            }
            GetExitCodeProcess(run.hProcess,&code);CloseHandle(run.hProcess);
        }
        MessageBoxW(tray,code==0?L"驱动程序已就绪。":code==3010?L"请保存工作并重新启动 Windows。":L"驱动程序未就绪，请检查设备管理器或重新运行增强功能安装程序。",L"Sanaka Doctor",MB_ICONINFORMATION);
    }
    RegCloseKey(key);
    if(manual&&!offered)MessageBoxW(tray,L"没有需要安装驱动的 VMware 显卡或 VirtIO 网卡。",L"Sanaka Doctor",MB_ICONINFORMATION);
}
