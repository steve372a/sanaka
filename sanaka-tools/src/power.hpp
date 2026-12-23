#pragma once
// Guest-wide opt-in. Load dynamically so the same binary still starts on NT 5.
namespace guestpower {
static const GUID high={0x8c5e7fda,0xe8bf,0x4a96,{0x9a,0x85,0xa6,0xe2,0x3a,0x8c,0x63,0x5c}};
static const WCHAR pref[]=L"Software\\Sanaka\\Performance";
struct Plans {
    using Get=DWORD (WINAPI*)(HKEY,GUID**);
    using Set=DWORD (WINAPI*)(HKEY,const GUID*);
    HMODULE mod=NULL;
    Get get=NULL;
    Set set=NULL;
    Plans(){
        WCHAR path[MAX_PATH];UINT n=GetSystemDirectoryW(path,MAX_PATH);
        if(n && n+14<MAX_PATH){lstrcatW(path,L"\\powrprof.dll");mod=LoadLibraryW(path);}
        if(mod){get=(Get)GetProcAddress(mod,"PowerGetActiveScheme");set=(Set)GetProcAddress(mod,"PowerSetActiveScheme");}
    }
    ~Plans(){if(mod)FreeLibrary(mod);}
    bool read(GUID &out){
        GUID *p=NULL;if(!get||!set||get(NULL,&p)!=ERROR_SUCCESS||!p)return false;
        out=*p;LocalFree(p);return true;
    }
    DWORD change(bool enable){
        GUID cur={},prev={},verify={};if(!read(cur))return ERROR_NOT_SUPPORTED;
        HKEY k;LONG r=RegCreateKeyExW(HKEY_CURRENT_USER,pref,0,NULL,0,KEY_QUERY_VALUE|KEY_SET_VALUE,NULL,&k,NULL);
        if(r!=ERROR_SUCCESS)return r;
        DWORD size=sizeof(prev),type=0;
        if(enable){
            if(IsEqualGUID(cur,high)){RegCloseKey(k);return ERROR_ALREADY_EXISTS;}
            r=RegSetValueExW(k,L"Previous",0,REG_BINARY,(BYTE*)&cur,sizeof(cur));
        }else{
            r=RegQueryValueExW(k,L"Previous",NULL,&type,(BYTE*)&prev,&size);
            if(!r&&(size!=sizeof(prev)||type!=REG_BINARY))r=ERROR_INVALID_DATA;
            if(!IsEqualGUID(cur,high))r=ERROR_CANCELLED;
        }
        const GUID &target=enable?high:prev;
        if(!r){
            r=set(NULL,&target);
            bool known=read(verify);
            if(!r&&(!known||!IsEqualGUID(verify,target)))r=ERROR_INVALID_STATE;
            // Retain the recovery record if the active scheme cannot be verified.
            if(known && ((enable && r && IsEqualGUID(verify,cur)) || (!enable && !r))) {
                LONG cleanup=RegDeleteValueW(k,L"Previous");
                if(!r && cleanup!=ERROR_FILE_NOT_FOUND)r=cleanup;
            }
        }
        RegCloseKey(k);return r;
    }
};
static void menu(HWND parent){
    Plans p;GUID cur={};
    if(!p.read(cur)){MessageBoxW(parent,L"当前系统不支持切换电源计划。",L"Sanaka Tools",MB_ICONINFORMATION);return;}
    bool enable=!IsEqualGUID(cur,high);
    if(MessageBoxW(parent,enable?L"将 Windows 的电源计划切换到高性能？\n这会影响整个系统，可能增加耗电和发热。再次点击此项可恢复原计划。":L"当前为高性能计划。要恢复 Sanaka 保存的上一个计划吗？",
        L"系统性能优化",MB_YESNO|MB_DEFBUTTON2|MB_ICONQUESTION)!=IDYES)return;
    DWORD err=p.change(enable);
    if(err==ERROR_FILE_NOT_FOUND||err==ERROR_CANCELLED)MessageBoxW(parent,L"没有可恢复的计划或当前计划已改变，请在 Windows 电源选项中选择。",L"Sanaka Tools",MB_ICONINFORMATION);
    else if(err)MessageBoxW(parent,(L"切换失败，Windows 错误代码 "+std::to_wstring(err)).c_str(),L"Sanaka Tools",MB_ICONWARNING);
    else MessageBoxW(parent,enable?L"已启用 Windows 高性能计划。":L"已恢复原电源计划。",L"Sanaka Tools",MB_ICONINFORMATION);
}
}
