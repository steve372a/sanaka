// Windows 2000 and later. All optional post-2000 entry points are resolved at runtime.
#define WINVER 0x0500
#define _WIN32_WINNT 0x0500
#define UNICODE
#define _UNICODE
#define NOMINMAX
#include <winsock2.h>
#include <windows.h>
#include <shlobj.h>
#include <oleacc.h>
#include <wininet.h>
#include <commdlg.h>
#include <string>
#include <vector>
#include <map>
#include <cstdio>
#include <algorithm>
using std::string;
using std::wstring;
using std::vector;
extern "C" DWORD WINAPI ClipboardWorker(void *);
extern "C" volatile LONG clipboardOnline;
static HANDLE stop;
static HWND tray;
static volatile LONG filesOnline, driveOnline;
static const UINT SHOW_STATUS=WM_APP+5;
static void check(bool ok){if(!ok)throw 1;}
static string number(unsigned long long n){char b[32];sprintf(b,"%I64u",n);return b;}
static string utf8(const wstring &s){
    int n=WideCharToMultiByte(CP_UTF8,0,s.c_str(),-1,NULL,0,NULL,NULL);check(n>0);
    string b(n,'\0');WideCharToMultiByte(CP_UTF8,0,s.c_str(),-1,&b[0],n,NULL,NULL);b.resize(n-1);return b;
}
static wstring wide(const string &s){
    check(s.find('\0')==string::npos);
    int n=MultiByteToWideChar(CP_UTF8,0,s.c_str(),-1,NULL,0);check(n>0);
    wstring b(n,L'\0');MultiByteToWideChar(CP_UTF8,0,s.c_str(),-1,&b[0],n);b.resize(n-1);
    check(utf8(b)==s);return b;
}
static vector<string> split(const string &s,char sep){
    vector<string> out;size_t start=0;
    while(start<s.size()){
        size_t i=s.find(sep,start);out.push_back(s.substr(start,i-start));if(i==string::npos)break;start=i+1;
    }return out;
}
static const string digits="ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
static string encode(const wstring &path){
    string out;unsigned bits=0,n=0;
    for(unsigned char c:utf8(path)){
        bits=(bits<<8)|c;n+=8;
        while(n>=6){n-=6;out+=digits[(bits>>n)&63];}
    }
    if(n)out+=digits[(bits<<(6-n))&63];
    while(out.size()%4)out+='=';
    return out;
}
static wstring decode(const string &s){
    string out;unsigned bits=0,n=0;
    for(char c:s){
        if(c=='=')break;
        size_t v=digits.find(c);check(v<64);bits=(bits<<6)|v;n+=6;
        if(n>=8){n-=8;out+=char(bits>>n);}
    }return wide(out);
}
struct File {
    HANDLE h;
    File(const wstring &name,bool write):h(CreateFileW(name.c_str(),write?GENERIC_WRITE:GENERIC_READ,FILE_SHARE_READ,NULL,
        write?CREATE_NEW:OPEN_EXISTING,FILE_FLAG_SEQUENTIAL_SCAN,NULL)){check(h!=INVALID_HANDLE_VALUE);}
    ~File(){if(h!=INVALID_HANDLE_VALUE)CloseHandle(h);}
};
struct Internet {
    HINTERNET h;
    explicit Internet(HINTERNET value):h(value){check(h!=NULL);}
    ~Internet(){InternetCloseHandle(h);}
};
struct Channel {
    unsigned port=0;
    string auth;
    string request(string path,string method="GET",string headers="",wstring file=L"",const string &body="")const{
        check(port>0 && port<=65535 && path.find_first_of("\r\n")==string::npos);
        Internet session(InternetOpenA("Sanaka Tools",INTERNET_OPEN_TYPE_DIRECT,NULL,NULL,0));
        DWORD timeout=15000;
        for(DWORD opt:{INTERNET_OPTION_CONNECT_TIMEOUT,INTERNET_OPTION_RECEIVE_TIMEOUT,INTERNET_OPTION_SEND_TIMEOUT})
            InternetSetOptionA(session.h,opt,&timeout,sizeof(timeout));
        Internet conn(InternetConnectA(session.h,"10.0.2.2",port,NULL,NULL,INTERNET_SERVICE_HTTP,0,0));
        Internet req(HttpOpenRequestA(conn.h,method.c_str(),("/"+path).c_str(),"HTTP/1.1",NULL,NULL,
            INTERNET_FLAG_NO_AUTO_REDIRECT|INTERNET_FLAG_NO_COOKIES|INTERNET_FLAG_NO_AUTH|INTERNET_FLAG_NO_UI|
            INTERNET_FLAG_NO_CACHE_WRITE|INTERNET_FLAG_RELOAD,0));
        if(!auth.empty())headers+="X-Sanaka: "+auth+"\r\n";
        if(!headers.empty())check(HttpAddRequestHeadersA(req.h,headers.c_str(),headers.size(),HTTP_ADDREQ_FLAG_ADD));
        char buf[32768];DWORD n,w;
        if(!file.empty() && method!="GET"){
            File src(file,false);LARGE_INTEGER size;check(GetFileSizeEx(src.h,&size)&&!size.HighPart);
            INTERNET_BUFFERSA b={};b.dwStructSize=sizeof(b);b.dwBufferTotal=size.LowPart;
            check(HttpSendRequestExA(req.h,&b,NULL,0,0));
            for(;;){
                check(ReadFile(src.h,buf,sizeof(buf),&n,NULL));if(!n)break;
                for(DWORD i=0;i<n;i+=w)check(InternetWriteFile(req.h,buf+i,n-i,&w)&&w);
            }
            check(HttpEndRequestA(req.h,NULL,0,0));
        }else check(HttpSendRequestA(req.h,NULL,0,body.empty()?NULL:(void*)body.data(),(DWORD)body.size()));
        DWORD status=0,len=sizeof(status);
        check(HttpQueryInfoA(req.h,HTTP_QUERY_STATUS_CODE|HTTP_QUERY_FLAG_NUMBER,&status,&len,NULL)&&status/100==2);
        if(!file.empty() && method=="GET"){
            char length[32];len=sizeof(length);bool known=HttpQueryInfoA(req.h,HTTP_QUERY_CONTENT_LENGTH,length,&len,NULL);
            unsigned long long total=0;
            File dst(file,true);
            try{
                for(;;){check(InternetReadFile(req.h,buf,sizeof(buf),&n));if(!n)break;
                    check(WriteFile(dst.h,buf,n,&w,NULL)&&w==n);total+=n;}
                check(!known || number(total)==length);
            }catch(...){CloseHandle(dst.h);dst.h=INVALID_HANDLE_VALUE;DeleteFileW(file.c_str());throw;}
            return "";
        }
        string out;
        for(;;){check(InternetReadFile(req.h,buf,sizeof(buf),&n));if(!n)break;
            check(out.size()+n<=16*1024*1024);out.append(buf,n);}
        return out;
    }
};

// IDispatch keeps WMI and the Explorer object model optional on old shells.
struct Value:VARIANT {
    Value(){VariantInit(this);}
    Value(const Value &v):Value(){check(SUCCEEDED(VariantCopy(this,const_cast<Value*>(&v))));}
    Value(long n):Value(){vt=VT_I4;lVal=n;}
    Value(const wchar_t *s):Value(){vt=VT_BSTR;bstrVal=SysAllocString(s);}
    ~Value(){VariantClear(this);}
    static Value create(const wchar_t *name){
        CLSID cls;check(SUCCEEDED(CLSIDFromProgID(name,&cls)));Value obj;
        check(SUCCEEDED(CoCreateInstance(cls,NULL,CLSCTX_SERVER,IID_IDispatch,(void**)&obj.pdispVal)));
        obj.vt=VT_DISPATCH;return obj;
    }
    Value get(const wchar_t *name,std::initializer_list<Value> args={})const{
        check(vt==VT_DISPATCH && pdispVal);DISPID id;auto key=const_cast<wchar_t*>(name);
        if(!wcscmp(name,L"_NewEnum"))id=DISPID_NEWENUM;
        else check(SUCCEEDED(pdispVal->GetIDsOfNames(IID_NULL,&key,1,LOCALE_USER_DEFAULT,&id)));
        vector<Value> reversed(args.size());
        for(size_t i=0;i<args.size();i++)check(SUCCEEDED(VariantCopy(&reversed[i],const_cast<Value*>(args.end()-1-i))));
        DISPPARAMS params={reversed.data(),NULL,(UINT)args.size(),0};Value result;
        check(SUCCEEDED(pdispVal->Invoke(id,IID_NULL,LOCALE_USER_DEFAULT,DISPATCH_PROPERTYGET|DISPATCH_METHOD,&params,&result,NULL,NULL)));
        return result;
    }
    long integer()const{Value temp;check(SUCCEEDED(VariantChangeType(&temp,const_cast<Value*>(this),0,VT_I4)));return temp.lVal;}
    wstring text()const{check(vt==VT_BSTR && bstrVal);return bstrVal;}
};
struct Connection:Channel {
    bool driveOnly=false;
    // Per worker only. Never cache a positive discovery or a failed firmware read.
    string lastMissingTable;
    DWORD lastWmi=0;
    unsigned misses=0;
    bool parse(const string &raw){
        for(string key:{"SanakaFiles:","SanakaDrive:"}){
            size_t i=raw.find(key);if(i==string::npos)continue;
            i+=key.size();size_t j=raw.find('-',i);if(j-i>5)continue;
            string s=raw.substr(j+1,48);unsigned p=atoi(raw.c_str()+i);
            if(!p||p>65535||number(p)!=raw.substr(i,j-i)||s.size()!=48||s.find_first_not_of("0123456789abcdef")!=string::npos)continue;
            port=p;auth=s;driveOnly=key=="SanakaDrive:";return true;
        }return false;
    }
    bool discover(){
        using ReadTable=UINT(WINAPI*)(DWORD,DWORD,PVOID,DWORD);
        auto table=(ReadTable)GetProcAddress(GetModuleHandleW(L"kernel32"),"GetSystemFirmwareTable");
        string firmware;
        if(table){UINT n=table(0x52534d42,0,NULL,0);
            if(n>0&&n<=1048576){
                firmware.resize(n);
                if(table(0x52534d42,0,&firmware[0],n)!=n)firmware.clear();
                else if(parse(firmware))return true;
            }
        }
        // SMBIOS is normally fixed at boot. Keep checking it every five seconds.
        // Give WMI two immediate opportunities during login, then retry it less
        // often only for an identical, successfully read table. NT 5 fallback
        // and any table change still trigger the full discovery path.
        if(firmware.empty()||firmware!=lastMissingTable)misses=0;
        if(misses>=2 && DWORD(GetTickCount()-lastWmi)<30000)return false;
        for(bool oem:{false,true})try{
            auto service=Value::create(L"WbemScripting.SWbemLocator").get(L"ConnectServer",{L".",oem?L"root\\cimv2":L"root\\wmi"});
            auto result=service.get(L"ExecQuery",{oem?L"SELECT * FROM Win32_ComputerSystem":L"SELECT * FROM MSSmBios_RawSMBiosTables"});
            auto enumerator=result.get(L"_NewEnum");check(enumerator.vt==VT_UNKNOWN && enumerator.punkVal);
            IEnumVARIANT *it=NULL;check(SUCCEEDED(enumerator.punkVal->QueryInterface(IID_IEnumVARIANT,(void**)&it)));
            Value item;ULONG count=0;it->Next(1,&item,&count);it->Release();check(count==1);
            auto data=item.get(oem?L"OEMStringArray":L"SMBiosData");
            check((data.vt==(VT_ARRAY|(oem?VT_BSTR:VT_UI1))||data.vt==(VT_ARRAY|VT_VARIANT))&&data.parray);
            long last,first;check(SUCCEEDED(SafeArrayGetLBound(data.parray,1,&first)) && first==0 &&
                SUCCEEDED(SafeArrayGetUBound(data.parray,1,&last))&&last>=0 && last<1048576);
            // Windows 2000 WMI returns a SAFEARRAY of individual VARIANTs.
            if(data.vt==(VT_ARRAY|VT_VARIANT)){
                string raw;
                for(long i=0;i<=last;i++){
                    Value v;check(SUCCEEDED(SafeArrayGetElement(data.parray,&i,&v)));
                    if(oem){if(parse(utf8(v.text())))return true;}
                    else raw+=char(v.integer());
                }
                if(parse(raw))return true;
                continue;
            }
            if(oem){for(long i=0;i<=last;i++){BSTR s=NULL;if(SUCCEEDED(SafeArrayGetElement(data.parray,&i,&s))&&s){string text=utf8(s);SysFreeString(s);if(parse(text))return true;}}}
            else{char *p;check(SUCCEEDED(SafeArrayAccessData(data.parray,(void**)&p)));string raw(p,last+1);SafeArrayUnaccessData(data.parray);if(parse(raw))return true;}
        }catch(...){}
        lastMissingTable.swap(firmware);
        lastWmi=GetTickCount();
        if(!lastMissingTable.empty()&&misses<2)++misses;
        return false;
    }
};

#include "transfer.hpp"
#include "live.hpp"
#include "share.hpp"
#include "doctor.hpp"
#include "power.hpp"
#include "motion.hpp"
#include "fastcopy.hpp"

// On-demand PnP diagnostics also work when the serial channel is in use.
static void usbStatus(HWND parent){
    HDEVINFO list=SetupDiGetClassDevsW(NULL,L"USB",NULL,DIGCF_PRESENT|DIGCF_ALLCLASSES);
    if(list==INVALID_HANDLE_VALUE){MessageBoxW(parent,L"无法读取 USB 设备列表。",L"Sanaka Tools",MB_ICONWARNING);return;}
    SP_DEVINFO_DATA dev={};dev.cbSize=sizeof(dev);
    wstring text;
    for(DWORD i=0;SetupDiEnumDeviceInfo(list,i,&dev);i++){
        WCHAR path[512]={},name[256]={};ULONG flags=0,problem=0;
        if(!SetupDiGetDeviceInstanceIdW(list,&dev,path,512,NULL)||wcsncmp(path,L"USB\\VID_",8))continue;
        if(!SetupDiGetDeviceRegistryPropertyW(list,&dev,SPDRP_FRIENDLYNAME,NULL,(BYTE*)name,sizeof(name),NULL) &&
           !SetupDiGetDeviceRegistryPropertyW(list,&dev,SPDRP_DEVICEDESC,NULL,(BYTE*)name,sizeof(name),NULL))name[0]=0;
        name[255]=0;
        text+=*name?name:L"USB 设备";text+=L"  ("+wstring(path+4,17)+L")\n";
        if(CM_Get_DevNode_Status(&flags,&problem,dev.DevInst,0)!=CR_SUCCESS)text+=L"无法查询驱动状态";
        else if(flags&DN_HAS_PROBLEM)text+=L"设备管理器错误代码 "+std::to_wstring(problem);
        else text+=(flags&DN_STARTED)?L"驱动已启动":L"驱动尚未启动";
        text+=L"\n\n";
    }
    SetupDiDestroyDeviceInfoList(list);
    if(text.empty())text=L"Windows 尚未识别到 USB 外设。\n\n";
    text+=L"是否打开设备管理器检查驱动？";
    if(MessageBoxW(parent,text.c_str(),L"Sanaka Tools · USB 设备",MB_ICONINFORMATION|MB_YESNO)==IDYES)
        ShellExecuteW(parent,L"open",L"devmgmt.msc",NULL,NULL,SW_SHOW);
}

static NOTIFYICONDATAW icon={};
static UINT taskbar;
static wstring graphics=L"";
static HANDLE workers[4]={};
static bool showingStatus=false;
static void monitor(){
    LPTHREAD_START_ROUTINE run[]={ClipboardWorker,shareWorker,live::worker,fileWorker};
    for(unsigned i=0;i<ARRAYSIZE(workers);i++){
        if(workers[i] && WaitForSingleObject(workers[i],0)==WAIT_TIMEOUT)continue;
        if(workers[i])CloseHandle(workers[i]);
        workers[i]=CreateThread(NULL,0,run[i],stop,0,NULL);
    }
}
static vector<wstring> status(){
    LONG drive=live::letter?live::letter:driveOnline;
    return {automaticDrivers()?L"Sanaka Doctor · 每次开机检查一次驱动":L"Sanaka Doctor · 开机检查驱动已关闭",clipboardOnline?L"剪贴板 · 已连接":L"剪贴板 · 等待连接",
        filesOnline?L"双向拖拽 · 已连接":L"双向拖拽 · 等待连接",
        drive>1?L"打开共享盘  ("+wstring(1,(wchar_t)drive)+L":)":drive?L"打开共享盘":L"共享盘 · 等待共享"};
}
static LRESULT CALLBACK message(HWND h,UINT msg,WPARAM w,LPARAM l){
    if(msg==taskbar){Shell_NotifyIconW(NIM_ADD,&icon);return 0;}
    if(msg==WM_TIMER){monitor();return 0;}
    if(msg==SHOW_STATUS){
        if(showingStatus)return 0;
        showingStatus=true;
        wstring text;for(auto &row:status())text+=row+L"\n";
        if(w)text=filesOnline?
            L"双向拖拽已连接\n\n把文件或文件夹拖进虚拟机的桌面或文件夹，也可以从虚拟机拖回电脑。无需开启共享盘或共享剪贴板。":
            L"双向拖拽正在等待连接\n\n请在 Windows 版 Sanaka 的控制台中打开「更多 → 文件共享与双向拖拽」，检查是否暂停传输。\n\n请确认虚拟机使用用户网络，且网卡驱动已安装。更改网络配置后需要关机再开机。";
        MessageBoxW(h,(w?text:text+graphics).c_str(),w?L"Sanaka Tools · 双向拖拽":L"Sanaka Tools",MB_OK|MB_ICONINFORMATION|MB_SETFOREGROUND);
        showingStatus=false;return 0;
    }
    if(msg==WM_APP+1 && (l==WM_RBUTTONUP||l==WM_LBUTTONUP||l==WM_CONTEXTMENU)){
        auto rows=status();HMENU menu=CreatePopupMenu();
        for(unsigned i=0;i<3;i++)AppendMenuW(menu,MF_STRING,i==2?7:1,rows[i].c_str());
        AppendMenuW(menu,MF_SEPARATOR,0,NULL);
        LONG shared=live::letter?live::letter:driveOnline;
        UINT flags=shared?MF_STRING:MF_GRAYED;
        AppendMenuW(menu,flags,2,rows[3].c_str());AppendMenuW(menu,MF_STRING,3,L"检查设备驱动…");
        AppendMenuW(menu,MF_STRING,11,L"高速复制文件…");
        AppendMenuW(menu,MF_STRING,8,L"USB 设备与驱动状态…");
        if(LOBYTE(GetVersion())>=6)AppendMenuW(menu,MF_STRING,9,L"系统性能优化 · 电源计划…");
        if(LOBYTE(GetVersion())>=6)AppendMenuW(menu,MF_STRING,10,L"系统性能优化 · 减少动画…");
        AppendMenuW(menu,MF_STRING|(automaticDrivers()?MF_CHECKED:0),6,L"开机检查驱动");
        AppendMenuW(menu,MF_SEPARATOR,0,NULL);AppendMenuW(menu,MF_STRING,4,L"关于 Sanaka Tools…");AppendMenuW(menu,MF_STRING,5,L"退出增强功能");
        POINT p;GetCursorPos(&p);SetForegroundWindow(h);
        UINT id=TrackPopupMenu(menu,TPM_RETURNCMD|TPM_RIGHTBUTTON,p.x,p.y,0,h,NULL);DestroyMenu(menu);PostMessageW(h,WM_NULL,0,0);
        if(id==1)PostMessageW(h,SHOW_STATUS,0,0);
        if(id==7)PostMessageW(h,SHOW_STATUS,1,0);
        if(id==2&&shared)ShellExecuteW(h,L"open",(wstring(1,(wchar_t)shared)+L":\\").c_str(),NULL,NULL,SW_SHOW);
        if(id==3)doctor(false,true);
        if(id==8)usbStatus(h);
        if(id==9)guestpower::menu(h);
        if(id==10)guestmotion::menu(h);
        if(id==11)fastcopy::launch(h);
        if(id==6)automaticDrivers(true);
        if(id==4)MessageBoxW(h,L"Sanaka Tools · Win32\nGPL 2.0\ngithub.com/steve372a/sanaka",L"关于 Sanaka Tools",MB_OK);
        if(id==5)PostMessageW(h,WM_CLOSE,0,0);return 0;
    }
    if(msg==WM_DESTROY){PostQuitMessage(0);return 0;}
    return DefWindowProcW(h,msg,w,l);
}
int WINAPI WinMain(HINSTANCE app,HINSTANCE,LPSTR args,int){
    if(!strcmp(args,"--fast-copy"))return fastcopy::dialog();
    const wchar_t *name=L"SanakaTools.Native";HWND prior=FindWindowW(name,NULL);
    if(strstr(args,"--stop")){if(prior)PostMessageW(prior,WM_CLOSE,0,0);return 0;}
    if(strstr(args,"--baseline")){doctor(true,false);return 0;}
    bool drag=strstr(args,"--drag")!=NULL;
    if(prior){if(drag||strstr(args,"--status")){SetForegroundWindow(prior);PostMessageW(prior,SHOW_STATUS,drag,0);}return 0;}
    auto dpi=(BOOL(WINAPI*)())GetProcAddress(GetModuleHandleW(L"user32"),"SetProcessDPIAware");if(dpi)dpi();
    WSADATA data;if(WSAStartup(MAKEWORD(2,2),&data))return 1;
    stop=CreateEventW(NULL,TRUE,FALSE,NULL);taskbar=RegisterWindowMessageW(L"TaskbarCreated");
    WNDCLASSW wc={};wc.hInstance=app;wc.lpfnWndProc=message;wc.lpszClassName=name;
    if(!RegisterClassW(&wc))return 1;
    tray=CreateWindowW(name,L"Sanaka Tools",0,0,0,0,0,NULL,NULL,app,NULL);if(!tray)return 1;
    icon.cbSize=NOTIFYICONDATAW_V2_SIZE;icon.hWnd=tray;icon.uID=1;icon.uFlags=NIF_ICON|NIF_MESSAGE|NIF_TIP;
    icon.hIcon=LoadIconW(app,MAKEINTRESOURCE(1));icon.uCallbackMessage=WM_APP+1;lstrcpyW(icon.szTip,L"Sanaka Tools");
    Shell_NotifyIconW(NIM_ADD,&icon);monitor();SetTimer(tray,1,3000,NULL);
    doctor(false,false);
    if(LOWORD(GetVersion())==0x0106){
        HMODULE dwm=LoadLibraryW(L"dwmapi.dll");BOOL on=FALSE;
        auto composition=(HRESULT(WINAPI*)(BOOL*))GetProcAddress(dwm,"DwmIsCompositionEnabled");
        graphics=composition&&SUCCEEDED(composition(&on))&&on?L"Aero · 已开启":L"Aero · 桌面合成关闭";
        if(dwm)FreeLibrary(dwm);
    }
    if(drag||strstr(args,"--status"))PostMessageW(tray,SHOW_STATUS,drag,0);
    MSG m;while(GetMessageW(&m,NULL,0,0)>0){TranslateMessage(&m);DispatchMessageW(&m);}
    Shell_NotifyIconW(NIM_DELETE,&icon);SetEvent(stop);WaitForMultipleObjects(ARRAYSIZE(workers),workers,TRUE,3000);
    return 0;
}
