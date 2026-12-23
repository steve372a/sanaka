// Resolve only real filesystem destinations. Never use a window title as a path.
static bool directory(const wstring &path){
    DWORD attr=GetFileAttributesW(path.c_str());return attr!=INVALID_FILE_ATTRIBUTES && (attr&FILE_ATTRIBUTE_DIRECTORY);
}
static wstring leaf(const wstring &name){
    check(!name.empty() && name.back()!=L'.' && name.back()!=L' ' && name.find_first_of(L"\\/:*?\"<>|")==wstring::npos);
    for(auto c:name)check(c>=32);
    wstring base=name.substr(0,name.find(L'.'));CharUpperBuffW(&base[0],base.size());
    check(base!=L"CON" && base!=L"NUL" && base!=L"AUX" && base!=L"PRN" &&
        !(base.size()==4 && (base.substr(0,3)==L"COM"||base.substr(0,3)==L"LPT") && iswdigit(base[3])));
    return name;
}
static wstring child(wstring base,const wstring &name){
    if(base.back()!=L'\\')base+=L'\\';
    base+=leaf(name);check(base.size()<MAX_PATH);return base;
}
static wstring windowClass(HWND h){wchar_t b[128]={};GetClassNameW(h,b,128);return b;}
// A Windows library is a shell item. Let Explorer choose its configured save folder.
// Resolve the Vista+ entry point dynamically so the same client still starts on NT 5.
static wstring libraryFolder(const wstring &path){
    if(path.size()<11 || _wcsicmp(path.c_str()+path.size()-11,L".library-ms"))return path;
    using CreateItem=HRESULT(WINAPI*)(PCWSTR,IBindCtx*,REFIID,void**);
    auto create=(CreateItem)GetProcAddress(GetModuleHandleW(L"shell32.dll"),"SHCreateItemFromParsingName");
    IShellItem *item=NULL,*dest=NULL;IShellLibrary *lib=NULL;PWSTR name=NULL;
    wstring result;
    if(create && SUCCEEDED(create(path.c_str(),NULL,IID_PPV_ARGS(&item))) &&
        SUCCEEDED(CoCreateInstance(__uuidof(ShellLibrary),NULL,CLSCTX_INPROC_SERVER,IID_PPV_ARGS(&lib))) &&
        SUCCEEDED(lib->LoadLibraryFromItem(item,STGM_READ)) &&
        SUCCEEDED(lib->GetDefaultSaveFolder(DSFT_DETECT,IID_PPV_ARGS(&dest))) &&
        SUCCEEDED(dest->GetDisplayName(SIGDN_FILESYSPATH,&name)) && name)result=name;
    CoTaskMemFree(name);
    if(dest)dest->Release();if(lib)lib->Release();if(item)item->Release();
    return result;
}
static wstring folder(const vector<string> &args,vector<wstring> *selected=NULL){
    check(args.size()==4);
    POINT p={LONG(atof(args[2].c_str())*(GetSystemMetrics(SM_CXSCREEN)-1)),LONG(atof(args[3].c_str())*(GetSystemMetrics(SM_CYSCREEN)-1))};
    bool paste=args[1]=="paste";
    HWND hit=WindowFromPoint(p),wnd=paste?GetForegroundWindow():GetAncestor(hit,GA_ROOT);
    wstring cls=windowClass(wnd),base;
    if(cls==L"Progman"||cls==L"WorkerW"){
        wchar_t desktop[MAX_PATH];check(SUCCEEDED(SHGetFolderPathW(NULL,CSIDL_DESKTOPDIRECTORY,NULL,0,desktop)));base=desktop;
    }else if(cls==L"CabinetWClass"||cls==L"ExploreWClass"){
        auto windows=Value::create(L"Shell.Application").get(L"Windows");long count=windows.get(L"Count").integer();
        for(long i=0;i<count;i++)try{
            auto w=windows.get(L"Item",{i});if((HWND)w.get(L"HWND").integer()!=wnd)continue;
            auto doc=w.get(L"Document");base=doc.get(L"Folder").get(L"Self").get(L"Path").text();
            if(selected){auto items=doc.get(L"SelectedItems");long n=items.get(L"Count").integer();
                for(long j=0;j<n;j++)selected->push_back(items.get(L"Item",{j}).get(L"Path").text());}
            break;
        }catch(...){}
    }
    base=libraryFolder(base);
    check(directory(base));if(paste)return base;
    wstring target=windowClass(hit);
    check(target==L"SysListView32"||target==L"SHELLDLL_DefView"||target==L"DirectUIHWND");
    if(selected && !selected->empty())return base;
    IAccessible *acc=NULL;Value id;
    if(SUCCEEDED(AccessibleObjectFromPoint(p,&acc,&id)) && acc){
        Value owner;owner.vt=VT_DISPATCH;owner.pdispVal=acc;
        long last=0;
        if(selected)acc->get_accChildCount(&last);else if(id.vt==VT_I4)last=id.lVal;
        for(long j=selected?1:last;j>0 && j<=last && j<=8192;j++){
            Value item(j),state;
            if(selected && (FAILED(acc->get_accState(item,&state)) || !(state.lVal&STATE_SYSTEM_SELECTED)))continue;
            BSTR name=NULL;if(FAILED(acc->get_accName(item,&name))||!name)continue;
            wstring label=name;SysFreeString(name);if(label.empty())continue;
            wstring path=child(base,label);
            if(!selected){check(directory(path));return path;}
            if(GetFileAttributesW(path.c_str())==INVALID_FILE_ATTRIBUTES){
                WIN32_FIND_DATAW data;HANDLE h=FindFirstFileW((path+L".*").c_str(),&data);
                if(h==INVALID_HANDLE_VALUE)continue;
                wstring match=data.cFileName;bool ambiguous=FindNextFileW(h,&data);FindClose(h);
                if(ambiguous)continue;
                path=child(base,match);
            }
            selected->push_back(path);
        }
    }return base;
}
struct Entry{wstring path,name;bool dir;unsigned long long size=0;FILETIME modified={};};
static void collect(const wstring &path,const wstring &name,vector<Entry> &items,unsigned long long &total){
    WIN32_FILE_ATTRIBUTE_DATA data;check(items.size()<100000 && GetFileAttributesExW(path.c_str(),GetFileExInfoStandard,&data));
    check(!(data.dwFileAttributes&FILE_ATTRIBUTE_REPARSE_POINT));bool dir=data.dwFileAttributes&FILE_ATTRIBUTE_DIRECTORY;
    auto size=dir?0:((unsigned long long)data.nFileSizeHigh<<32)+data.nFileSizeLow;
    items.push_back({path,name,dir,size,data.ftLastWriteTime});
    if(!dir){total+=size;return;}
    WIN32_FIND_DATAW f;HANDLE h=FindFirstFileW((path+L"\\*").c_str(),&f);check(h!=INVALID_HANDLE_VALUE);
    try{do{
        wstring sub=f.cFileName;if(sub!=L"." && sub!=L"..")collect(child(path,sub),name+L"/"+sub,items,total);
    }while(FindNextFileW(h,&f));check(GetLastError()==ERROR_NO_MORE_FILES);}
    catch(...){FindClose(h);throw;}FindClose(h);
}
static vector<wstring> clipboardFiles(){
    vector<wstring> paths;if(!OpenClipboard(NULL))return paths;
    HDROP drop=(HDROP)GetClipboardData(CF_HDROP);
    if(drop){UINT n=DragQueryFileW(drop,0xffffffff,NULL,0);
        for(UINT i=0;i<n;i++){wchar_t path[MAX_PATH];if(DragQueryFileW(drop,i,NULL,0)<MAX_PATH && DragQueryFileW(drop,i,path,MAX_PATH))paths.push_back(path);}}
    CloseClipboard();return paths;
}
static void upload(const Channel &ch,const vector<wstring> &paths,string mode){
    try{
        check(!paths.empty());vector<Entry> entries;unsigned long long total=0;
        for(auto &p:paths)collect(p,leaf(p.substr(p.find_last_of(L'\\')+1)),entries,total);
        auto id=ch.request("begin/"+mode+"/"+number(total),"POST");
        for(auto &e:entries)ch.request((e.dir?"dir/":"file/")+id,"POST","X-Name: "+encode(e.name)+"\r\n",e.dir?L"":e.path);
        ch.request("commit/"+id+"/"+mode,"POST");
    }catch(...){ch.request("cancel","POST");}
}
static void download(const Channel &ch,const vector<string> &args,const vector<string> &lines){
    wstring dest=folder(args),stage=child(dest,L".Sanaka-"+leaf(wide(args[0])));
    check(lines.size()>1 && CreateDirectoryW(stage.c_str(),NULL));
    SetFileAttributesW(stage.c_str(),FILE_ATTRIBUTE_HIDDEN);
    vector<Entry> made,roots;size_t moved=0;
    try{
        for(size_t i=1;i<lines.size();i++){
            bool dir=lines[i][0]=='d';check(dir||lines[i][0]=='f');
            wstring path=stage,name=decode(lines[i].substr(2));auto parts=split(utf8(name),'/');check(!parts.empty());
            for(auto &part:parts){DWORD attr=GetFileAttributesW(path.c_str());check(attr!=INVALID_FILE_ATTRIBUTES && !(attr&FILE_ATTRIBUTE_REPARSE_POINT));path=child(path,wide(part));}
            if(dir)check(CreateDirectoryW(path.c_str(),NULL));
            else ch.request("get/"+args[0]+"/"+number(i-1),"GET","",path);
            made.push_back({path,name,dir});if(parts.size()==1)roots.push_back(made.back());
        }
        for(auto &r:roots)check(GetFileAttributesW(child(dest,r.name).c_str())==INVALID_FILE_ATTRIBUTES);
        for(auto &r:roots){check(MoveFileW(r.path.c_str(),child(dest,r.name).c_str()));moved++;}
    }catch(...){
        while(moved){auto &r=roots[--moved];MoveFileW(child(dest,r.name).c_str(),r.path.c_str());}
        for(auto it=made.rbegin();it!=made.rend();++it){if(it->dir)RemoveDirectoryW(it->path.c_str());else DeleteFileW(it->path.c_str());}
        RemoveDirectoryW(stage.c_str());throw;
    }RemoveDirectoryW(stage.c_str());
    for(auto &r:roots)SHChangeNotify(r.dir?SHCNE_MKDIR:SHCNE_CREATE,SHCNF_PATHW|SHCNF_FLUSHNOWAIT,child(dest,r.name).c_str(),NULL);
    SHChangeNotify(SHCNE_UPDATEDIR,SHCNF_PATHW|SHCNF_FLUSHNOWAIT,dest.c_str(),NULL);
}
// Advertise selected entries only. A native drop target may seek or read a
// subset. Never accept a filesystem path from the receiver.
struct DragSelection {
    string id;
    vector<Entry> entries;
    DWORD last=0;
    void clear(){id.clear();entries.clear();}
    void offer(const Channel &ch,const vector<string> &args){
        clear();
        vector<wstring> selected;
        string body;
        try{
            folder(args,&selected);
            unsigned long long total=0;
            for(auto &p:selected)collect(p,leaf(p.substr(p.find_last_of(L'\\')+1)),entries,total);
            for(auto &e:entries){
                body+=(e.dir?"d ":"f ")+number(e.size)+" "+encode(e.name)+"\n";
                check(body.size()<=16*1024*1024);
            }
            id=args[1];last=GetTickCount();
        }catch(...){clear();body.clear();}
        ch.request("offer/"+args[1],"POST","",L"",body);
    }
    void slice(const Channel &ch,const vector<string> &args){
        string body;
        try{
            auto key=split(args[1],'.'),range=split(args[3],':');
            check(key.size()==2 && !id.empty() && key[0]==id && range.size()==2);
            auto &e=entries.at(strtoul(args[2].c_str(),NULL,10));
            unsigned long long offset=_strtoui64(range[0].c_str(),NULL,10);
            DWORD count=strtoul(range[1].c_str(),NULL,10);
            check(!e.dir && count && count<=1024*1024 && offset<=e.size && count<=e.size-offset);
            for(auto p=e.path;p.size()>3;){
                DWORD attr=GetFileAttributesW(p.c_str());check(attr!=INVALID_FILE_ATTRIBUTES && !(attr&FILE_ATTRIBUTE_REPARSE_POINT));
                auto end=p.find_last_of(L'\\');if(end==wstring::npos || end<3)break;p.resize(end);
            }
            File src(e.path,false);BY_HANDLE_FILE_INFORMATION info;
            check(GetFileInformationByHandle(src.h,&info) && !CompareFileTime(&info.ftLastWriteTime,&e.modified));
            check((((unsigned long long)info.nFileSizeHigh<<32)+info.nFileSizeLow)==e.size);
            LARGE_INTEGER pos;pos.QuadPart=offset;check(SetFilePointerEx(src.h,pos,NULL,FILE_BEGIN));
            body.resize(count);DWORD n=0;check(ReadFile(src.h,&body[0],count,&n,NULL) && n==count);
            last=GetTickCount();
        }catch(...){body.clear();}
        ch.request("slice/"+args[1],"POST","",L"",body);
    }
};
static DWORD WINAPI fileWorker(void *){
    CoInitialize(NULL);Connection ch;DWORD last=GetClipboardSequenceNumber();
    InterlockedExchange(&filesOnline,0);
    // An unresponsive removable drive must never block drag and drop discovery.
    while(!ch.discover() && WaitForSingleObject(stop,5000)==WAIT_TIMEOUT){}
    if(!ch.port || ch.driveOnly){WaitForSingleObject(stop,INFINITE);CoUninitialize();return 0;}
    DragSelection selection;DWORD delay=100;
    while(WaitForSingleObject(stop,delay)==WAIT_TIMEOUT)try{
        delay=100;
        if(!selection.id.empty() && GetTickCount()-selection.last>240000)selection.clear();
        string reply=ch.request("poll","GET","X-Sanaka-Drag: 1\r\n");InterlockedExchange(&filesOnline,1);
        if(reply.empty()||reply=="noclip"){
            DWORD current=GetClipboardSequenceNumber();
            if(last!=current && reply.empty() && IsClipboardFormatAvailable(CF_HDROP))upload(ch,clipboardFiles(),"copy");
            last=current;continue;
        }
        auto lines=split(reply,'\n');auto args=split(lines.at(0),' ');check(args.size()==4);
        if(args[0]=="offer"){
            selection.offer(ch,args);delay=0;
        }else if(args[0]=="slice"){
            selection.slice(ch,args);delay=0;
        }else if(args[0]=="hover"){
            bool valid=false;try{folder(args);valid=true;}catch(...){}
            ch.request("hover/"+args[1]+(valid?"/ok":"/no"),"POST");
        }else if(args[0]=="export"){
            vector<wstring> selected;try{folder(args,&selected);}catch(...){selected.clear();}
            upload(ch,selected,"drag");
        }else{
            bool ok=false;try{download(ch,args,lines);ok=true;}catch(...){}
            ch.request("done/"+args[0]+(ok?"/ok":"/failed"),"POST");
        }
    }catch(...){InterlockedExchange(&filesOnline,0);WaitForSingleObject(stop,1500);}
    CoUninitialize();return 0;
}
