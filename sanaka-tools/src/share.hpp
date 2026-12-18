// USB mass storage works independently of the clipboard/file transfer channel.
static Connection boot;
static LONG usbLetter(){
    DWORD mask=GetLogicalDrives();WCHAR path[]=L"D:\\",label[64];
    UINT previous=SetErrorMode(SEM_FAILCRITICALERRORS);
    LONG result=0;
    for(int i=3;i<26;i++)if(mask&(1u<<i)){
        path[0]=L'A'+i;
        if(GetDriveTypeW(path)==DRIVE_REMOVABLE&&GetVolumeInformationW(path,label,64,NULL,NULL,NULL,NULL,0)&&!lstrcmpiW(label,L"SANAKA")){result=path[0];break;}
    }
    SetErrorMode(previous);return result;
}
static DWORD WINAPI shareWorker(void *){
    CoInitialize(NULL);HANDLE files=NULL;DWORD last=0,retry=0,mask=0,checked=0;
    while(WaitForSingleObject(stop,1000)==WAIT_TIMEOUT){
        DWORD now=GetTickCount(),current=GetLogicalDrives();
        if(mask!=current||now-checked>=15000){
            mask=current;checked=now;InterlockedExchange(&driveOnline,usbLetter());
        }
        if(!files&&!boot.driveOnly&&now-last>=retry){
            last=now;retry=retry?std::min<DWORD>(60000,retry*2):5000;
            if(boot.discover()&&!boot.driveOnly)files=CreateThread(NULL,0,fileWorker,&boot,0,NULL);
        }
    }
    if(files){WaitForSingleObject(files,2000);CloseHandle(files);}CoUninitialize();return 0;
}
