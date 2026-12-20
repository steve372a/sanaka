// USB mass storage works independently of the clipboard/file transfer channel.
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
    DWORD mask=0,checked=0;
    while(WaitForSingleObject(stop,1000)==WAIT_TIMEOUT){
        DWORD now=GetTickCount(),current=GetLogicalDrives();
        if(mask!=current||now-checked>=15000){
            mask=current;checked=now;InterlockedExchange(&driveOnline,usbLetter());
        }
    }
    return 0;
}
