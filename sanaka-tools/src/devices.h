#pragma once
#include <setupapi.h>
#include <cfgmgr32.h>
enum { SVGA=0, VIRTIO=1 };
typedef struct { DWORD model[2]; BOOL ready[2]; WCHAR id[2][256]; } Devices;
static BOOL inspectDevices(Devices *out){
    HDEVINFO list=SetupDiGetClassDevsW(NULL,L"PCI",NULL,DIGCF_PRESENT|DIGCF_ALLCLASSES);
    if(list==INVALID_HANDLE_VALUE)return FALSE;
    SP_DEVINFO_DATA dev;dev.cbSize=sizeof(dev);
    for(DWORD i=0;SetupDiEnumDeviceInfo(list,i,&dev);i++){
        WCHAR ids[1024],prefix[22],service[128]; DWORD type; ULONG flags,problem;
        if(!SetupDiGetDeviceRegistryPropertyW(list,&dev,SPDRP_HARDWAREID,&type,(BYTE*)ids,sizeof(ids),NULL)||type!=REG_MULTI_SZ)continue;
        ids[1023]=0;lstrcpynW(prefix,ids,22);
        int k=SVGA;DWORD model=1;
        if(lstrcmpiW(prefix,L"PCI\\VEN_15AD&DEV_0405")){
            k=VIRTIO;
            if(!lstrcmpiW(prefix,L"PCI\\VEN_1AF4&DEV_1041"))model=2;
            else if(lstrcmpiW(prefix,L"PCI\\VEN_1AF4&DEV_1000"))continue;
        }
        BOOL ready=SetupDiGetDeviceRegistryPropertyW(list,&dev,SPDRP_SERVICE,NULL,(BYTE*)service,sizeof(service),NULL)&&
            (k==VIRTIO?!lstrcmpiW(service,L"netkvm"):(!lstrcmpiW(service,L"vm3dmp")||!lstrcmpiW(service,L"vm3dmp_loader")||!lstrcmpiW(service,L"vmx_svga")))&&
            CM_Get_DevNode_Status(&flags,&problem,dev.DevInst,0)==CR_SUCCESS&&(flags&DN_STARTED)&&!(flags&DN_HAS_PROBLEM);
        if(!out->model[k]||!ready){out->model[k]=model;out->ready[k]=ready;lstrcpynW(out->id[k],ids,256);}
    }
    BOOL ok=GetLastError()==ERROR_NO_MORE_ITEMS;
    SetupDiDestroyDeviceInfoList(list);return ok;
}
