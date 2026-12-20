/* Built with the pinned static libusb. The WinUSB backend uses DEVINST as
 * session_data. Query the matching devnode without opening the peripheral. */
#include "libusbi.h"
#include <cfgmgr32.h>
#include <initguid.h>
#include <devpkey.h>
#include <stdio.h>

static void property(DEVINST node, ULONG key, WCHAR *out) {
    ULONG type, size=510;
    if (CM_Get_DevNode_Registry_PropertyW(node,key,&type,out,&size,0)!=CR_SUCCESS || type!=REG_SZ) *out=0;
    out[255]=0;
}
static void quoted(const WCHAR *s) {
    putchar('"');
    while (*s) printf("\\u%04x",(unsigned)*s++);
    putchar('"');
}
int main(void) {
    libusb_context *ctx=NULL;
    libusb_device **devices;
    if(libusb_init(&ctx))return 1;
    ssize_t count=libusb_get_device_list(ctx,&devices);
    if(count<0)return 2;
    for(int i=0;i<count;i++) {
        libusb_device *d=devices[i];
        struct libusb_device_descriptor desc;
        if(libusb_get_device_descriptor(d,&desc)||!d->device_address||!d->bus_number||desc.bDeviceClass==9)continue;
        DEVINST n=(DEVINST)d->session_data;
        WCHAR id[256]={0},driver[256],name[256];
        if(CM_Get_Device_IDW(n,id,255,0)!=CR_SUCCESS||_wcsnicmp(id,L"USB\\VID_",8))continue;
        property(n,CM_DRP_SERVICE,driver);
        ULONG size=sizeof(name);DEVPROPTYPE type;
        if(CM_Get_DevNode_PropertyW(n,&DEVPKEY_Device_BusReportedDeviceDesc,&type,(PBYTE)name,&size,0)!=CR_SUCCESS || type!=DEVPROP_TYPE_STRING) *name=0;
        name[255]=0;
        if(!*name)property(n,CM_DRP_FRIENDLYNAME,name);
        if(!*name)property(n,CM_DRP_DEVICEDESC,name);
        struct libusb_config_descriptor *config=NULL;
        int protected=desc.bDeviceClass==3 || libusb_get_config_descriptor(d,0,&config)!=0;
        if(config){
            for(int j=0;j<config->bNumInterfaces;j++){
                const struct libusb_interface *it=&config->interface[j];
                for(int k=0;k<it->num_altsetting;k++){
                    const struct libusb_interface_descriptor *a=&it->altsetting[k];
                    if(a->bInterfaceClass==3 || a->bInterfaceClass==9 || (a->bInterfaceClass==255&&a->bInterfaceSubClass==66&&a->bInterfaceProtocol==1)) protected=1;
                }
            }
            libusb_free_config_descriptor(config);
        }
        if(protected)continue;
        printf("{\"bus\":%u,\"addr\":%u,\"vid\":%u,\"pid\":%u,\"speed\":%d,\"instance\":",d->bus_number,d->device_address,desc.idVendor,desc.idProduct,(int)d->speed);
        quoted(id);printf(",\"name\":");quoted(name);printf(",\"driver\":");quoted(driver);puts("}");
    }
    libusb_free_device_list(devices,1);libusb_exit(ctx);return 0;
}
