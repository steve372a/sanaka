// DXVK Native 1.9.2b. VMVGA blits render targets into the QEMU console.
#include "wsi_mode.h"
#include "wsi_monitor.h"
#include "wsi_window.h"
#include "wsi_presenter.h"
namespace dxvk::wsi {
HMONITOR getDefaultMonitor(){return (HMONITOR)1;}
HMONITOR enumMonitors(uint32_t n){return n ? (HMONITOR)0 : getDefaultMonitor();}
bool getDisplayName(HMONITOR, WCHAR (&name)[32]){name[0]='0'; name[1]=0;return true;}
bool getDesktopCoordinates(HMONITOR,RECT* r){*r={0,0,1920,1080};return true;}
bool getCurrentDisplayMode(HMONITOR,WsiMode* m){*m={1920,1080,{60,1},32,false};return true;}
bool getDesktopDisplayMode(HMONITOR h,WsiMode* m){return getCurrentDisplayMode(h,m);}
bool getDisplayMode(HMONITOR h,uint32_t i,WsiMode* m){return !i && getCurrentDisplayMode(h,m);}
VkResult createSurface(HWND,const Rc<vk::InstanceFn>&,VkSurfaceKHR*){return VK_ERROR_SURFACE_LOST_KHR;}
void getWindowSize(HWND h,uint32_t* w,uint32_t* b){
  const auto size=(const uint32_t*)h;
  if(w)*w=size?size[0]:1;
  if(b)*b=size?size[1]:1;
}
void resizeWindow(HWND,DxvkWindowState*,uint32_t,uint32_t){}
bool setWindowMode(HMONITOR,HWND,const WsiMode*,bool){return false;}
bool enterFullscreenMode(HMONITOR,HWND,DxvkWindowState*,bool){return false;}
bool leaveFullscreenMode(HWND,DxvkWindowState*){return true;}
bool restoreDisplayMode(HMONITOR){return true;}
HMONITOR getWindowMonitor(HWND){return getDefaultMonitor();}
bool isWindow(HWND h){return h!=0;}
}
