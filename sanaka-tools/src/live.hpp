// Private COM1 channel. Windows owns all filesystem operations on its local mirror.
// Frames: SNL1, little endian length and CRC32, then exactly length bytes.
namespace live {
static volatile LONG letter;
static DWORD crc(const string &s){
    DWORD n=~0u;
    for(unsigned char c:s){n^=c;for(int i=0;i<8;i++)n=(n>>1)^((n&1)?0xedb88320u:0);}
    return ~n;
}
struct Port {
    HANDLE h=INVALID_HANDLE_VALUE;
    ~Port(){if(h!=INVALID_HANDLE_VALUE)CloseHandle(h);}
    void open(){
        h=CreateFileW(L"\\\\.\\COM1",GENERIC_READ|GENERIC_WRITE,0,NULL,OPEN_EXISTING,0,NULL);
        check(h!=INVALID_HANDLE_VALUE);
        DCB d={};d.DCBlength=sizeof(d);d.BaudRate=115200;d.ByteSize=8;d.fBinary=TRUE;
        d.fDtrControl=DTR_CONTROL_ENABLE;d.fRtsControl=RTS_CONTROL_ENABLE;
        COMMTIMEOUTS timeouts={100,0,1000,0,5000};
        SetupComm(h,65536,65536);check(SetCommState(h,&d)&&SetCommTimeouts(h,&timeouts));
    }
    void exact(void *dst,DWORD size,bool idle=false){
        DWORD start=GetTickCount();
        while(size){
            DWORD got=0;check(ReadFile(h,dst,size,&got,NULL));
            if(got){start=GetTickCount();idle=false;}
            check((idle||GetTickCount()-start<12000) && WaitForSingleObject(stop,0)==WAIT_TIMEOUT);
            size-=got;dst=(char*)dst+got;
        }
    }
    string receive(bool idle){
        DWORD header[3];exact(header,12,idle);check(header[0]==0x314c4e53 && header[1]>0 && header[1]<=16384);
        string body(header[1],0);exact(&body[0],header[1]);check(crc(body)==header[2]);return body;
    }
    void send(const string &body){
        DWORD header[]={0x314c4e53,(DWORD)body.size(),crc(body)};
        string raw((char*)header,12);raw+=body;
        for(size_t i=0;i<raw.size();){
            DWORD count=0;check(WriteFile(h,raw.data()+i,std::min<size_t>(8192,raw.size()-i),&count,NULL)&&count);i+=count;
        }
    }
};
template<class T> static string metadata(const T &data){
    check(!(data.dwFileAttributes&FILE_ATTRIBUTE_REPARSE_POINT));
    if(data.dwFileAttributes&FILE_ATTRIBUTE_DIRECTORY)return "d";
    return number(((ULONGLONG)data.nFileSizeHigh<<32)|data.nFileSizeLow)+":"+
      number(((ULONGLONG)data.ftLastWriteTime.dwHighDateTime<<32)|data.ftLastWriteTime.dwLowDateTime);
}
static string stamp(const wstring &path){
    WIN32_FILE_ATTRIBUTE_DATA data;
    if(!GetFileAttributesExW(path.c_str(),GetFileExInfoStandard,&data)){
        check(GetLastError()==ERROR_FILE_NOT_FOUND||GetLastError()==ERROR_PATH_NOT_FOUND);return "-";
    }
    return metadata(data);
}
static void notifyDrive(const wstring &name,bool added){
    SHChangeNotify(added?SHCNE_DRIVEADD:SHCNE_DRIVEREMOVED,SHCNF_PATHW|SHCNF_FLUSHNOWAIT,(name+L"\\").c_str(),NULL);
}
static bool mapping(const wstring &name,wstring &target){
    WCHAR paths[4096];
    if(QueryDosDeviceW(name.c_str(),paths,4096)){target=paths;return true;}
    target.clear();return GetLastError()==ERROR_FILE_NOT_FOUND;
}
static bool define(DWORD flags,const wstring &name,const wstring &target){
    if(DefineDosDeviceW(flags|DDD_NO_BROADCAST_SYSTEM,name.c_str(),target.c_str()))return true;
    return GetLastError()==ERROR_INVALID_PARAMETER&&DefineDosDeviceW(flags,name.c_str(),target.c_str());
}
// Never pop the top mapping blindly. Only remove this user's private temp mirror.
static bool unmap(const wstring &name,const wstring &root=L""){
    wstring target;if(!mapping(name,target))return false;
    if(target.empty())return true;
    if(root.empty()){
        WCHAR base[MAX_PATH]={};if(GetTempPathW(MAX_PATH,base)>=MAX_PATH||!*base)return false;
        wstring prefix=L"\\??\\"+wstring(base)+L"Sanaka-";
        if(target.size()!=prefix.size()+38||lstrcmpiW(target.substr(0,prefix.size()).c_str(),prefix.c_str()))return true;
        GUID id;WCHAR tag[40];auto tail=target.substr(prefix.size());
        if(tail.front()!=L'{'||FAILED(CLSIDFromString(&tail[0],&id))||!StringFromGUID2(id,tag,40)||lstrcmpiW(tag,tail.c_str()))return true;
    }else if(lstrcmpiW(target.c_str(),(L"\\??\\"+root).c_str()))return false;
    if(!define(DDD_RAW_TARGET_PATH|DDD_REMOVE_DEFINITION|DDD_EXACT_MATCH_ON_REMOVE,name,target))return false;
    wstring after;if(!mapping(name,after)||!lstrcmpiW(after.c_str(),target.c_str()))return false;
    notifyDrive(name,!after.empty());return true;
}
struct Mirror {
    wstring root,drive,temporary,file;
    string previous,expected,key;
    std::map<string,string> saved;
    bool frozen=false,tracked=false;
    HANDLE stream=INVALID_HANDLE_VALUE;
    HANDLE changes=INVALID_HANDLE_VALUE;
    DWORD scanned=0;
    bool valid=false;
    bool writing=false,ro=false;
    void release(){
        if(stream!=INVALID_HANDLE_VALUE){CloseHandle(stream);stream=INVALID_HANDLE_VALUE;}
        if(!temporary.empty()){DeleteFileW(temporary.c_str());temporary.clear();}
    }
    bool freeze(){
        if(writing)release();
        if(changes!=INVALID_HANDLE_VALUE){FindCloseChangeNotification(changes);changes=INVALID_HANDLE_VALUE;}
        if(!drive.empty()&&!frozen){
            if(!unmap(drive,root))return false;
            InterlockedExchange(&letter,0);
            frozen=true;
        }
        return true;
    }
    bool detach(){
        release();
        if(!freeze())return false;
        drive.clear();frozen=false;tracked=false;saved.clear();
        if(!root.empty()){RemoveDirectoryW(root.c_str());root.clear();}
        previous.clear();valid=false;return true;
    }
    ~Mirror(){detach();}
    void start(bool readonly){
        check(root.empty());ro=readonly;
        WCHAR base[MAX_PATH]={};check(GetTempPathW(MAX_PATH,base)<MAX_PATH && *base);
        GUID id;WCHAR tag[40];check(SUCCEEDED(CoCreateGuid(&id))&&StringFromGUID2(id,tag,40));
        wstring dest=child(base,L"Sanaka-"+wstring(tag));check(CreateDirectoryW(dest.c_str(),NULL));root=dest;
        DWORD mask=GetLogicalDrives();
        for(wchar_t c: wstring(L"STUVWXYZRQPONMLKJIHGFED")){
            if(mask&(1u<<(c-L'A')))continue;
            wstring name=wstring(1,c)+L":";
            wstring target;if(!mapping(name,target)||!target.empty())continue;
            if(define(DDD_RAW_TARGET_PATH,name,L"\\??\\"+root)){
                drive=name;InterlockedExchange(&letter,c);
                changes=FindFirstChangeNotificationW(root.c_str(),TRUE,FILE_NOTIFY_CHANGE_FILE_NAME|FILE_NOTIFY_CHANGE_DIR_NAME|FILE_NOTIFY_CHANGE_SIZE|FILE_NOTIFY_CHANGE_LAST_WRITE);
                notifyDrive(name,true);return;
            }
        }
        throw 1;
    }
    wstring resolve(const string &relative){
        check(!relative.empty() && relative.front()!='/' && relative.back()!='/');
        wstring p=root;
        for(auto &part:split(relative,'/')){check(stamp(p)=="d");p=child(p,wide(part));}
        return p;
    }
    void scan(const wstring &dir,string prefix,string &out,std::map<string,string> *missing=nullptr){
        check(stamp(dir)=="d");WIN32_FIND_DATAW entry;
        HANDLE find=FindFirstFileW((dir+L"\\*").c_str(),&entry);
        if(find==INVALID_HANDLE_VALUE){check(GetLastError()==ERROR_FILE_NOT_FOUND);return;}
        try{
            do{
                wstring name=entry.cFileName;if(name==L"."||name==L"..")continue;
                auto p=child(dir,name);string version=metadata(entry);
                string nameKey=prefix+utf8(name);
                if(!missing||!missing->erase(nameKey)||saved.at(nameKey)!=version){
                    out+=version+"\t"+nameKey+"\n";check(out.size()<=8*1024*1024);
                }
                if(version=="d")scan(p,nameKey+"/",out,missing);
            }while(FindNextFileW(find,&entry));
            check(GetLastError()==ERROR_NO_MORE_FILES);
        }catch(...){FindClose(find);throw;}
        FindClose(find);
    }
    string command(const string &raw){
        if(raw=="START\tro"||raw=="START\trw"){start(raw=="START\tro");return utf8(drive);}
        check(!drive.empty());
        if(raw=="TRACK"){
            check(!frozen&&!tracked);tracked=true;
            return "TRACKED\t"+utf8(root.substr(root.size()-38));
        }
        if(raw=="FREEZE"){check(tracked&&freeze());return "FROZEN\t"+utf8(drive);}
        if(raw=="CHANGES"){
            check(frozen);release();auto missing=saved;string rows;
            scan(root,"",rows,&missing);
            for(const auto &entry:missing){rows+="-\t"+entry.first+"\n";check(rows.size()<=8*1024*1024);}
            return "+"+rows;
        }
        if(raw=="CLEAN"){
            check(frozen);release();
            // Only versions acknowledged by both endpoints may be retired.
            for(auto it=saved.rbegin();it!=saved.rend();++it){
                auto p=resolve(it->first);check(stamp(p)==it->second);
                if(ro&&it->second!="d")SetFileAttributesW(p.c_str(),FILE_ATTRIBUTE_NORMAL);
                check(it->second=="d"?RemoveDirectoryW(p.c_str()):DeleteFileW(p.c_str()));
            }
            saved.clear();string rest;scan(root,"",rest);check(rest.empty());return "OK";
        }
        if(raw=="LIST"||raw=="FINAL"){
            release();
            if(changes!=INVALID_HANDLE_VALUE){
                DWORD state=WaitForSingleObject(changes,0);
                if(state==WAIT_TIMEOUT&&valid&&raw=="LIST"&&GetTickCount()-scanned<10000)return "=";
                if(state!=WAIT_TIMEOUT&&(state!=WAIT_OBJECT_0||!FindNextChangeNotification(changes))){
                    FindCloseChangeNotification(changes);changes=INVALID_HANDLE_VALUE;
                }
            }
            valid=false;string rows;scan(root,"",rows);scanned=GetTickCount();valid=true;
            if(rows==previous)return "=";
            previous=rows;return "+"+rows;
        }
        if(raw=="NEXT"){
            check(!writing&&stream!=INVALID_HANDLE_VALUE);char block[8192];DWORD n=0;
            check(ReadFile(stream,block,sizeof(block),&n,NULL));
            if(!n){release();return "END";}return "B"+string(block,n);
        }
        if(raw[0]=='W'){
            DWORD n=0;check(writing&&stream!=INVALID_HANDLE_VALUE&&WriteFile(stream,raw.data()+1,raw.size()-1,&n,NULL)&&n==raw.size()-1);return "OK";
        }
        if(raw=="END"){
            check(writing&&stream!=INVALID_HANDLE_VALUE&&FlushFileBuffers(stream));CloseHandle(stream);stream=INVALID_HANDLE_VALUE;
            check(stamp(file)==expected);
            if(ro&&expected!="-")SetFileAttributesW(file.c_str(),FILE_ATTRIBUTE_NORMAL);
            check(MoveFileExW(temporary.c_str(),file.c_str(),MOVEFILE_WRITE_THROUGH|(expected=="-"?0:MOVEFILE_REPLACE_EXISTING)));
            temporary.clear();if(ro)SetFileAttributesW(file.c_str(),FILE_ATTRIBUTE_READONLY);
            string value=stamp(file);if(tracked)saved[key]=value;return value;
        }
        auto args=split(raw,'\t');check(args.size()==3);release();valid=false;
        // The parent of a removed child may already be gone. Forget the old
        // stamp only. A recreated object will be picked up by the next scan.
        if(args[0]=="ACK"&&tracked&&args[1]=="-"){saved.erase(args[2]);return "OK";}
        key=args[2];file=resolve(key);expected=args[1];check(stamp(file)==expected);
        if(args[0]=="ACK"&&tracked){
            saved[key]=expected;
            return "OK";
        }
        check(!frozen||args[0]=="GET");
        if(args[0]=="DIR"){check(expected=="-"&&CreateDirectoryW(file.c_str(),NULL));if(tracked)saved[key]="d";return "d";}
        if(args[0]=="DEL"){
            if(ro&&expected!="d")SetFileAttributesW(file.c_str(),FILE_ATTRIBUTE_NORMAL);
            check(expected=="d"?RemoveDirectoryW(file.c_str()):DeleteFileW(file.c_str()));saved.erase(key);return "-";
        }
        writing=args[0]=="PUT";
        if(writing){
            WCHAR temp[MAX_PATH];check(GetTempFileNameW(root.c_str(),L"snk",0,temp));temporary=temp;
            stream=CreateFileW(temp,GENERIC_WRITE,0,NULL,TRUNCATE_EXISTING,FILE_ATTRIBUTE_NORMAL,NULL);
        }else{
            check(args[0]=="GET"&&!ro);
            stream=CreateFileW(file.c_str(),GENERIC_READ,FILE_SHARE_READ,NULL,OPEN_EXISTING,FILE_FLAG_SEQUENTIAL_SCAN,NULL);
        }
        check(stream!=INVALID_HANDLE_VALUE);return "OK";
    }
};
static DWORD WINAPI worker(void *){
    bool recover=true;
    while(WaitForSingleObject(stop,0)==WAIT_TIMEOUT)try{
        Port port;port.open();Mirror mirror;
        if(recover){
            DWORD mask=GetLogicalDrives();
            for(wchar_t c=L'D';c<=L'Z';c++)if(mask&(1u<<(c-L'A')))unmap(wstring(1,c)+L":");
            recover=false;
        }
        for(;;){
            string raw=port.receive(mirror.drive.empty());
            if(raw.compare(0,5,"PING\t")==0){
                if(!mirror.drive.empty()){port.send("!");continue;}
                port.send(raw.compare(0,7,"PING\t2\t")==0?"V2\t"+raw:raw);continue;
            }
            if(raw=="STOP"){port.send(mirror.detach()?"OK":"!");continue;}
            if(raw.size()==9&&raw.compare(0,7,"DETACH\t")==0&&raw[7]>='D'&&raw[7]<='Z'&&raw[8]==':'){
                wstring name=wide(raw.substr(7));
                bool ok=mirror.drive.empty()?unmap(name):(mirror.drive==name&&mirror.detach());
                if(ok&&letter==name[0])InterlockedExchange(&letter,0);
                port.send(ok?"DETACHED\t"+raw.substr(7):"!");continue;
            }
            string response;
            try{response=mirror.command(raw);}catch(...){mirror.release();response="!";}
            port.send(response);
        }
    }catch(...){WaitForSingleObject(stop,1000);}
    return 0;
}
}
