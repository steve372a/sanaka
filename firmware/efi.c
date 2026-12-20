// SPDX-License-Identifier: LGPL-3.0-or-later
// OVMF adapter. Menu, input handling, animations and benchmarks live in menu.c.
#include <stddef.h>
#include <efi.h>
#undef VOLATILE
#include "resources.h"
#define SN_EFI
#include "menu.c"

static EFI_SYSTEM_TABLE *st;
static EFI_BOOT_SERVICES *bs;
static EFI_GRAPHICS_OUTPUT_PROTOCOL *gop;
static EFI_GUID video_guid=EFI_GRAPHICS_OUTPUT_PROTOCOL_GUID, block_guid=EFI_BLOCK_IO_PROTOCOL_GUID;
static EFI_GUID rel_guid=EFI_SIMPLE_POINTER_PROTOCOL_GUID, abs_guid=EFI_ABSOLUTE_POINTER_PROTOCOL_GUID;
static EFI_SIMPLE_POINTER_PROTOCOL *rel;
static EFI_ABSOLUTE_POINTER_PROTOCOL *abs_ptr;
static Menu m;
static u32 back[W*H],picture[W*H];
static int px=320,py=350,down;
static u32 ticks;
void *memset(void *dst,int c,size_t n){u8 *p=dst;while(n--)*p++=c;return dst;}
void *memcpy(void *dst,const void *s,size_t n){u8 *p=dst;const u8 *q=s;while(n--)*p++=*q++;return dst;}
static u8 in8(int port){u8 a;__asm__ volatile("inb %w1,%0":"=a"(a):"d"(port));return a;}
static void debug(int c){__asm__ volatile("outb %0,%w1"::"a"((u8)c),"d"(0x402));}
static void trace(int action,int frames,int ms){
    debug('S');debug('N');debug(' ');
    int values[]={action,frames,ms};
    for(int i=0;i<3;i++){int n=values[i];for(int j=1000;j;j/=10)debug('0'+n/j%10);debug(' ');}debug(10);
}
static u32 now(u32 delay){return (u32)__builtin_ia32_rdtsc()+delay*ticks;}
static void wait_input(void){bs->Stall(3000);}
static void frame(void *dst,const void *src,u32 bytes){
    if(dst){int n=bytes/4;__asm__ volatile("rep movsl":"+D"(dst),"+S"(src),"+c"(n)::"memory");}
    else gop->Blt(gop,(void*)src,EfiBltBufferToVideo,0,0,0,0,W,bytes/(W*4),0);
}
// OVMF can publish an empty console pointer even without a tablet driver.
// Read only QEMU's tablet report in F2/F12, leaving other USB devices alone.
typedef struct UsbIo UsbIo;
struct UsbIo {
    EFI_STATUS (EFIAPI *control)(UsbIo *,void *,int,UINT32,void *,UINTN,UINT32 *);
    void *transfers[5];
    EFI_STATUS (EFIAPI *device)(UsbIo *,void *);
    void *config;
    EFI_STATUS (EFIAPI *interface_desc)(UsbIo *,void *);
};
static UsbIo *tablet;
static int tablet_errors;
static void find_tablet(void){
    EFI_GUID guid={0x2b2f68d6,0x0cd2,0x44cf,{0x8e,0x8b,0xbb,0xa2,0x0b,0x1b,0x5b,0x75}};
    EFI_HANDLE *handles;UINTN count;
    if(bs->LocateHandleBuffer(ByProtocol,&guid,NULL,&count,&handles))return;
    for(UINTN i=0;i<count;i++){
        UsbIo *usb;u8 d[18],iface[9];
        if(bs->HandleProtocol(handles[i],&guid,(void **)&usb) || usb->device(usb,d) || usb->interface_desc(usb,iface))continue;
        if(d[8]==0x27 && d[9]==6 && d[10]==1 && !d[11] && !iface[2] && iface[5]==3 && !iface[6] && !iface[7]){
            tablet=usb;break;
        }
    }
    bs->FreePool(handles);
}
static int input(int *x,int *y,int *click){
    EFI_SIMPLE_POINTER_STATE r;EFI_ABSOLUTE_POINTER_STATE a;int press=down;
    if(rel && !rel->GetState(rel,&r)){
        px=min(W-1,max(0,px+r.RelativeMovementX));py=min(H-1,max(0,py+r.RelativeMovementY));press=r.LeftButton;
    }
    if(abs_ptr && !abs_ptr->GetState(abs_ptr,&a)){
        u32 mx=abs_ptr->Mode->AbsoluteMaxX,my=abs_ptr->Mode->AbsoluteMaxY;
        if(mx && my){px=((u32)a.CurrentX*(W-1))/mx;py=((u32)a.CurrentY*(H-1))/my;}
        press=a.ActiveButtons&1;
    }
    if(tablet){
        u8 request[8]={0xa1,1,0,1,0,0,6,0},report[6]={0};UINT32 status;
        if(tablet->control(tablet,request,0,50,report,6,&status) || status){
            if(++tablet_errors>=3)tablet=NULL;
        }
        else {
            tablet_errors=0;
            int tx=report[1]+256*report[2],ty=report[3]+256*report[4];
            if(tx || ty || report[0] || down){
                px=min(W-1,tx*W/32768);py=min(H-1,ty*H/32768);press=report[0]&1;
            }
        }
    }
    *x=px;*y=py;*click=press&&!down;down=press;
    EFI_INPUT_KEY k;
    if(st->ConIn->ReadKeyStroke(st->ConIn,&k))return -1;
    const u8 codes[]={0,0x48,0x50,0x4d,0x4b,0x47,0x4f,0x52,0x53,0x49,0x51,0x3b,0x3c,0x3d,0x3e,0x3f,0x40,0x41,0x42,0x43,0x44,0x85,0x86,1};
    if(k.ScanCode && k.ScanCode<sizeof(codes))return codes[k.ScanCode];
    int c=k.UnicodeChar;
    return c=='\r'?0x1c:c=='\t'?15:c==' '?0x39:c==27?1:c=='0'?11:c>='1'&&c<='9'?c-'1'+2:-1;
}
static int read64(void *disk,u32 block,void *buf){
    EFI_BLOCK_IO_PROTOCOL *io=disk;u32 n=(io->Media->LastBlock+1)>>7;
    return !n || io->ReadBlocks(io,io->Media->MediaId,(UINT64)(block%n)<<7,65536,buf);
}
static void fade(int out){
    u32 start=now(0);
    for(int i=1;i<=18;i++){
        u32 deadline=start+ticks*300/18*i;
        if(i<18 && (int)(now(0)-deadline)>0)continue;
        int t=ease((out?18-i:i)*256/18);
        for(int j=0;j<W*H;j++)back[j]=scale(picture[j],t);
        while((int)(now(0)-deadline)<0)__asm__ volatile("pause");
        frame(m.fb,back,sizeof(back));
    }
}
static void settings(void){
    m.hold=5;m.speed=1;
    __asm__ volatile("outw %w0,%w1"::"a"(0x19),"d"(0x510));
    u32 n=0;for(int i=0;i<4;i++)n=n*256+in8(0x511);
    int hold=0,speed=0;
    for(u32 j=0;j<n && j<4096;j++){
        u8 f[64];for(int i=0;i<64;i++)f[i]=in8(0x511);
        const char *prefix="opt/sanaka/";int i=0;while(prefix[i] && f[8+i]==prefix[i])i++;
        if(!prefix[i]){int sel=f[4]*256+f[5];if(f[8+i]=='h')hold=sel;if(f[8+i]=='s')speed=sel;}
    }
    if(hold){__asm__ volatile("outw %w0,%w1"::"a"(hold),"d"(0x510));int h=in8(0x511)-48;if(h==2||h==8)m.hold=h;}
    if(speed){__asm__ volatile("outw %w0,%w1"::"a"(speed),"d"(0x510));m.speed=in8(0x511)-48;}
    // SeaBIOS treats the multi-device CMOS boot sequence as Auto. Only a
    // single explicit drive maps to a saved F2 priority.
    __asm__ volatile("outb %0,$0x70"::"a"((u8)0x3d));m.order=in8(0x71);if(m.order>3)m.order=0;
}
static EFI_HANDLE disks[SN_MAX];
static EFI_GUID path_guid=EFI_DEVICE_PATH_PROTOCOL_GUID,fs_guid=EFI_SIMPLE_FILE_SYSTEM_PROTOCOL_GUID;
static EFI_GUID net_guid=EFI_LOAD_FILE_PROTOCOL_GUID;
static EFI_DEVICE_PATH *path_for(EFI_HANDLE device){
    EFI_DEVICE_PATH *p=NULL;bs->HandleProtocol(device,&path_guid,(void**)&p);return p;
}
static int path_size(EFI_DEVICE_PATH *p,int type,int subtype){
    int n=0;
    while(p && !IsDevicePathEnd(p) && n<4096){
        int len=DevicePathNodeLength(p);if(len<4)return -1;
        if(p->Type==type && p->SubType==subtype)return n;
        n+=len;p=NextDevicePathNode(p);
    }
    return type?-1:n;
}
static int same_prefix(void *a,void *b,int len){
    for(int i=0;i<len;i++)if(((u8*)a)[i]!=((u8*)b)[i])return 0;
    return 1;
}
static struct sn_console console;
static void message(const char *original){
    const char *p=sn_translate(sn_atlas,original);
    while(*p)sn_character(&console,sn_atlas,*p++);
    frame(m.fb,back,sizeof(back));
}
static int launch(EFI_HANDLE parent,EFI_DEVICE_PATH *p){
    EFI_HANDLE child;
    if(!bs->LoadImage(TRUE,parent,p,NULL,0,&child)){
        bs->SetWatchdogTimer(300,0,0,NULL);bs->StartImage(child,NULL,NULL);bs->SetWatchdogTimer(0,0,0,NULL);
        return 1;
    }
    return 0;
}
// A one-time selection must not rewrite BootOrder or affect future boots.
static int boot_device(EFI_HANDLE parent,int index){
    EFI_DEVICE_PATH *disk=path_for(disks[index]);int prefix=path_size(disk,0,0);
    if(!disk || prefix<=0)return 0;
    if(m.devices[index].type==4)return launch(parent,disk);
    EFI_HANDLE *list;UINTN count;
    if(bs->LocateHandleBuffer(ByProtocol,&fs_guid,NULL,&count,&list))return 0;
    for(UINTN i=0;i<count;i++){
        EFI_DEVICE_PATH *path=path_for(list[i]);int n=path_size(path,0,0);
        if(n<prefix || n>4096 || !same_prefix(disk,path,prefix))continue;
        static const CHAR16 *names[]={
#ifdef __i386__
            L"\\EFI\\BOOT\\BOOTIA32.EFI",
#else
            L"\\EFI\\BOOT\\BOOTX64.EFI",
#endif
            L"\\EFI\\Microsoft\\Boot\\bootmgfw.efi"};
        for(int j=0;j<2;j++){
            static u8 buf[4352];int size=2;while(names[j][size/2-1])size+=2;
            memcpy(buf,path,n);buf[n]=4;buf[n+1]=4;buf[n+2]=size+4;buf[n+3]=0;
            memcpy(buf+n+4,names[j],size);memcpy(buf+n+4+size,"\x7f\xff\x04\0",4);
            if(launch(parent,(EFI_DEVICE_PATH*)buf)){bs->FreePool(list);return 1;}
        }
    }
    bs->FreePool(list);
    return 0;
}
// Respect registered vendor loaders outside the standard EFI directory.
// OVMF's built-in shell and UI use firmware-volume paths, not file paths.
static int registered_loader(void){
    EFI_GUID global=EFI_GLOBAL_VARIABLE;
    UINT16 order[128];UINTN bytes=sizeof(order);
    EFI_STATUS result=st->RuntimeServices->GetVariable(L"BootOrder",&global,NULL,&bytes,order);
    if(result)return result!=EFI_NOT_FOUND;
    for(UINTN i=0;i<bytes/2;i++){
        CHAR16 key[]=L"Boot0000";
        for(int j=0;j<4;j++)key[7-j]=L"0123456789ABCDEF"[order[i]>>(4*j)&15];
        static u8 data[8192];UINTN size=sizeof(data);
        result=st->RuntimeServices->GetVariable(key,&global,NULL,&size,data);
        if(result==EFI_BUFFER_TOO_SMALL)return 1;
        if(result || size<12 || !(data[0]&1))continue;
        UINTN len=data[4]+256*data[5],p=6;
        while(p+2<=size && (data[p]||data[p+1]))p+=2;
        p+=2;if(p+len>size)continue;
        for(UINTN end=p+len;p+4<=end;){
            UINTN n=data[p+2]+256*data[p+3];if(n<4 || p+n>end)break;
            if(data[p]==MEDIA_DEVICE_PATH && data[p+1]==MEDIA_FILEPATH_DP)return 1;
            p+=n;
        }
    }
    return 0;
}
// Avoid reporting an empty FAT volume as a successful firmware handoff.
static int has_filesystem(int index){
    EFI_DEVICE_PATH *disk=path_for(disks[index]);int prefix=path_size(disk,0,0);
    if(!disk || prefix<=0)return 1;
    EFI_HANDLE *list;UINTN count;int found=0;
    if(bs->LocateHandleBuffer(ByProtocol,&fs_guid,NULL,&count,&list))return 0;
    for(UINTN i=0;i<count;i++){
        EFI_DEVICE_PATH *path=path_for(list[i]);
        if(!path || path_size(path,0,0)<prefix || !same_prefix(disk,path,prefix))continue;
        EFI_SIMPLE_FILE_SYSTEM_PROTOCOL *fs;EFI_FILE_HANDLE root,dir;
        if(bs->HandleProtocol(list[i],&fs_guid,(void**)&fs) || fs->OpenVolume(fs,&root))continue;
        if(!root->Open(root,&dir,L"\\EFI",EFI_FILE_MODE_READ,0)){dir->Close(dir);found=1;}
        root->Close(root);
        if(found || registered_loader()){found=1;break;}
    }
    bs->FreePool(list);return found;
}
static void detect_svga(void){
    EFI_GUID pci=EFI_PCI_IO_PROTOCOL_GUID;
    EFI_HANDLE *list;UINTN count;
    if(bs->LocateHandleBuffer(ByProtocol,&pci,NULL,&count,&list))return;
    for(UINTN i=0;i<count;i++){
        EFI_PCI_IO_PROTOCOL *io;u32 id,bar[3];
        if(bs->HandleProtocol(list[i],&pci,(void**)&io) ||
           io->Pci.Read(io,EfiPciIoWidthUint32,0,1,&id) || id!=0x040515ad ||
           io->Pci.Read(io,EfiPciIoWidthUint32,16,3,bar) ||
           !(bar[0]&1) || (bar[1]&7) || (bar[2]&7))continue;
        m.svga=bar[0]&0xfffc;m.video=bar[1]&~15u;m.fifo=bar[2]&~15u;break;
    }
    bs->FreePool(list);
}
static void devices(void){
    EFI_HANDLE *list;UINTN count;int number[6]={0};
    if(!bs->LocateHandleBuffer(AllHandles,NULL,NULL,&count,&list)){
        for(UINTN i=0;i<count;i++)bs->ConnectController(list[i],NULL,NULL,TRUE);
        bs->FreePool(list);
    }
    detect_svga();
    if(bs->LocateHandleBuffer(ByProtocol,&block_guid,NULL,&count,&list))count=0;
    for(UINTN i=0;i<count && m.count<SN_MAX;i++){
        EFI_BLOCK_IO_PROTOCOL *io;
        if(bs->HandleProtocol(list[i],&block_guid,(void**)&io)||io->Media->LogicalPartition)continue;
        int type=io->Media->BlockSize==2048?3:path_size(path_for(list[i]),3,MSG_USB_DP)>=0?5:io->Media->RemovableMedia?1:2;
        if(type==2 && !m.disk && io->Media->BlockSize==512)m.disk=io;
        disks[m.count]=list[i];m.devices[m.count++]=(struct sn_device){type,++number[type],0,((io->Media->LastBlock+1)*io->Media->BlockSize)>>20};
    }
    if(count)bs->FreePool(list);
    if(!bs->LocateHandleBuffer(ByProtocol,&net_guid,NULL,&count,&list)){
        for(UINTN i=0;i<count && m.count<SN_MAX;i++)if(path_size(path_for(list[i]),3,MSG_MAC_ADDR_DP)>=0){
            disks[m.count]=list[i];m.devices[m.count++]=(struct sn_device){4,++number[4],0,0};
        }
        bs->FreePool(list);
    }
}
EFI_STATUS EFIAPI efi_main(EFI_HANDLE image,EFI_SYSTEM_TABLE *system){
    st=system;bs=st->BootServices;trace(0,0,0);
    if(bs->LocateProtocol(&video_guid,NULL,(void**)&gop))return EFI_SUCCESS;
    u32 old=gop->Mode->Mode,mode=0;
    for(;mode<gop->Mode->MaxMode;mode++){
        EFI_GRAPHICS_OUTPUT_MODE_INFORMATION *info;UINTN len;
        if(gop->QueryMode(gop,mode,&len,&info))continue;
        int match=info->HorizontalResolution==W && info->VerticalResolution==H;
        bs->FreePool(info);if(match && !gop->SetMode(gop,mode))break;
    }
    if(mode==gop->Mode->MaxMode)return EFI_SUCCESS;
    bs->SetWatchdogTimer(0,0,0,NULL);
    if(gop->Mode->Info->PixelFormat==PixelBlueGreenRedReserved8BitPerColor && gop->Mode->Info->PixelsPerScanLine==W)
        m.fb=(void*)(UINTN)gop->Mode->FrameBufferBase;
    m.back=back;m.input=input;m.frame=frame;m.wait=wait_input;m.trace=trace;m.now=now;m.read64k=read64;
    u32 start=now(0);bs->Stall(20000);ticks=(now(0)-start)/20;
    settings();devices();trace(9,m.count,ticks/1000);
    bs->LocateProtocol(&rel_guid,NULL,(void**)&rel);bs->LocateProtocol(&abs_guid,NULL,(void**)&abs_ptr);
    const u8 *s=sn_splash+8;
    for(int j=0;j<W*H;){int n=s[0]+256*s[1];s+=2;int repeat=n&32768;n&=32767;
        while(n--){if(repeat)picture[j]=picture[j-W];else{picture[j]=s[0]+256*s[1]+65536*s[2];s+=3;}j++;}}
    m.linked=in8(SN_PORT)==0x53;if(m.linked)send_byte('~');
    fade(0);int key=-1,x,y,click;
    for(int j=0;j<m.hold*200;j++){
        key=input(&x,&y,&click);if(key==0x3c||key==0x86||key==1)break;bs->Stall(5000);
    }
    fade(1);
    int selection=-1;
    if(key==0x3c||key==0x86){
        m.setup=key==0x3c;EFI_TIME time={0};st->RuntimeServices->GetTime(&time,NULL);
        m.clock[0]=time.Year;m.clock[1]=time.Month;m.clock[2]=time.Day;m.clock[3]=time.Hour;m.clock[4]=time.Minute;m.clock[5]=time.Second;
        find_tablet();
        selection=menu(&m);
        tablet=NULL;
        if(m.apply_clock){time.Year=m.clock[0];time.Month=m.clock[1];time.Day=m.clock[2];time.Hour=m.clock[3];time.Minute=m.clock[4];time.Second=m.clock[5];st->RuntimeServices->SetTime(&time);}
    }
    if(m.linked)send_byte('!');trace(8,selection+1,0);
    fill(back,W*H,0);console.base=(void*)back;console.bytes=4;
    message("Sanaka UEFI\n");
    const char *attempt[]={NULL,"Booting from Floppy...\n","Booting from Hard Disk...\n",
        "Booting from DVD/CD...\n","Booting from Network...\n","Booting from USB...\n"};
    int media=0;
    // OVMF owns BootOrder. Only launch a loader ourselves for a one-time choice.
    for(int pass=-1;pass<m.count;pass++){
        int i=pass<0?selection:pass;
        if(i<0 || (pass>=0 && i==selection))continue;
        int type=m.devices[i].type;
        EFI_BLOCK_IO_PROTOCOL *io;
        int empty=type!=4 && !bs->HandleProtocol(disks[i],&block_guid,(void**)&io) && !io->Media->MediaPresent;
        if(empty || pass<0)message(attempt[type]);
        if(empty){
            if(m.linked)send_byte("?ijknu"[type]);
            message("Boot failed: no media present.\n\n");continue;
        }
        if(type!=4 && !has_filesystem(i)){
            if(pass>=0)message(attempt[type]);
            if(m.linked)send_byte("?IJKNU"[type]);
            message("Boot failed: no EFI loader found.\n\n");continue;
        }
        media++;
        if(pass<0){
            int returned=boot_device(image,i);
            gop->SetMode(gop,mode);
            message(returned?"Boot failed: EFI loader returned.\n\n":"Boot failed: no EFI loader found.\n\n");
        }
    }
    if(!media){
        message("No bootable device.\n");
        if(m.linked)send_byte('-');
        bs->Stall(5000000);
    }
    else if(selection>=0)bs->Stall(1000000);
    if(media && m.linked)send_byte('+');
    gop->SetMode(gop,old);
    return EFI_SUCCESS;
}
