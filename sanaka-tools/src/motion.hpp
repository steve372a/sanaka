#pragma once
// Current user only. SystemParametersInfo is also available on NT 5, but
// SPI_*CLIENTAREAANIMATION needs Vista. Never edit the binary preference mask.
namespace guestmotion {
static const WCHAR pref[]=L"Software\\Sanaka\\Performance";
static const WCHAR saved[]=L"OriginalMotionV1";
static bool read(DWORD &bits){
    ANIMATIONINFO a={sizeof(a),0}; BOOL menu=FALSE,client=FALSE;
    if(!SystemParametersInfoW(SPI_GETANIMATION,sizeof(a),&a,0) ||
       !SystemParametersInfoW(SPI_GETMENUANIMATION,0,&menu,0) ||
       !SystemParametersInfoW(0x1042,0,&client,0))return false;
    bits=(a.iMinAnimate?1:0)|(menu?2:0)|(client?4:0);return true;
}
static bool apply(DWORD bits){
    ANIMATIONINFO a={sizeof(a),int(bits&1)};DWORD check=0;
    const UINT f=SPIF_UPDATEINIFILE|SPIF_SENDCHANGE;
    bool ok=SystemParametersInfoW(SPI_SETANIMATION,sizeof(a),&a,f)!=0;
    ok &= SystemParametersInfoW(SPI_SETMENUANIMATION,0,(PVOID)(UINT_PTR)!!(bits&2),f)!=0;
    ok &= SystemParametersInfoW(0x1043,0,(PVOID)(UINT_PTR)!!(bits&4),f)!=0;
    return ok && read(check) && check==bits;
}
static LONG previous(HKEY key,DWORD &v){
    DWORD len=sizeof(v),type=0; LONG e=RegQueryValueExW(key,saved,NULL,&type,(BYTE*)&v,&len);
    if(!e && (type!=REG_DWORD || len!=sizeof(v) || !v || v>7))return ERROR_INVALID_DATA;
    return e;
}
static LONG change(bool enable){
    DWORD cur=0,old=0;if(!read(cur))return ERROR_NOT_SUPPORTED;
    HKEY key;LONG e=RegCreateKeyExW(HKEY_CURRENT_USER,pref,0,NULL,0,KEY_QUERY_VALUE|KEY_SET_VALUE,NULL,&key,NULL);
    if(e)return e;
    e=previous(key,old);
    if(enable){
        if(!e)e=ERROR_ALREADY_EXISTS;
        if(e==ERROR_FILE_NOT_FOUND && cur){
            e=RegSetValueExW(key,saved,0,REG_DWORD,(BYTE*)&cur,sizeof(cur));
            if(!e&&!apply(0)){
                if(apply(cur))RegDeleteValueW(key,saved);
                e=ERROR_WRITE_FAULT;
            }
        }
    }else if(!e){
        if(apply(old))e=RegDeleteValueW(key,saved);
        else {apply(cur);e=ERROR_WRITE_FAULT;}
    }
    RegCloseKey(key);return e;
}
static void menu(HWND parent){
    DWORD cur=0,old=0;HKEY key;LONG e=RegOpenKeyExW(HKEY_CURRENT_USER,pref,0,KEY_QUERY_VALUE,&key);
    if(!e){e=previous(key,old);RegCloseKey(key);}
    if((e && e!=ERROR_FILE_NOT_FOUND)||!read(cur)){
        MessageBoxW(parent,L"无法读取系统动画设置或原始记录。",L"Sanaka Tools",MB_ICONWARNING);return;
    }
    bool enable=e==ERROR_FILE_NOT_FOUND;
    if(enable&&!cur){MessageBoxW(parent,L"系统已关闭这三项动画。",L"Sanaka Tools",MB_ICONINFORMATION);return;}
    if(MessageBoxW(parent,enable?L"为当前用户关闭窗口缩放、菜单和控件动画？保留 Aero 桌面合成。再次点击可恢复当前设置。":L"恢复上次保存的三项 Windows 动画设置？这会覆盖之后手动修改的动画选项。",L"系统性能优化",MB_YESNO|MB_DEFBUTTON2|MB_ICONQUESTION)!=IDYES)return;
    e=change(enable);
    if(e)MessageBoxW(parent,(L"未能完整应用设置，请检查 Windows 性能选项。错误代码 "+std::to_wstring(e)).c_str(),L"Sanaka Tools",MB_ICONWARNING);
    else MessageBoxW(parent,enable?L"已减少系统动画。":L"已恢复原动画设置。",L"Sanaka Tools",MB_ICONINFORMATION);
}
}
