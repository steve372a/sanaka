Unicode true
Name "Sanaka Tools"
OutFile "..\dist\setup.exe"
InstallDir "$PROGRAMFILES\Sanaka Tools"
RequestExecutionLevel admin
SetCompressor /SOLID lzma
!include "WinVer.nsh"
!include "x64.nsh"
Var ResultText
XPStyle on

; Modern UI 2
!include "MUI2.nsh"

; ------ Theme: nsis3-metro ------
!define MUI_HEADERIMAGE
!define MUI_HEADERIMAGE_BITMAP "${NSISDIR}\Contrib\Graphics\Header\nsis3-metro.bmp"
!define MUI_HEADERIMAGE_RIGHT
!define MUI_HEADERIMAGE_BITMAP_RIGHT "${NSISDIR}\Contrib\Graphics\Header\nsis3-metro-right.bmp"
!define MUI_WELCOMEFINISHPAGE_BITMAP "${NSISDIR}\Contrib\Graphics\Wizard\nsis3-metro.bmp"

; Icons
!define MUI_ICON "${NSISDIR}\Contrib\Graphics\Icons\modern-install-colorful.ico"
!define MUI_UNICON "${NSISDIR}\Contrib\Graphics\Icons\modern-uninstall-colorful.ico"

; Abort warning
!define MUI_ABORTWARNING

; Pages - fixed install path (no directory page)
!define MUI_WELCOMEPAGE_TEXT "$(Welcome)"
!insertmacro MUI_PAGE_WELCOME
!insertmacro MUI_PAGE_LICENSE "gpl-2.0.txt"
!insertmacro MUI_PAGE_INSTFILES
!define MUI_FINISHPAGE_TEXT "$ResultText"
!define MUI_FINISHPAGE_TEXT_REBOOT "$ResultText"
!define MUI_FINISHPAGE_REBOOTLATER_DEFAULT
!insertmacro MUI_PAGE_FINISH

; Languages
!insertmacro MUI_LANGUAGE "SimpChinese"
!insertmacro MUI_LANGUAGE "English"

LangString Welcome ${LANG_SIMPCHINESE} "安装剪贴板、双向拖放与 Sanaka Doctor。自动检测 VMware 显卡和 VirtIO 网卡并安装匹配的驱动。Windows 7 会尝试开启 Aero。可在小鱼菜单关闭每次开机的驱动检查。驱动沿用原有许可。"
LangString Welcome ${LANG_ENGLISH} "Install clipboard support, file transfer and Sanaka Doctor. Install matching VMware graphics and VirtIO network drivers. Windows 7 will also try to enable Aero. You can turn off driver checks in the tray menu. Drivers retain their licenses."
LangString Clipboard ${LANG_SIMPCHINESE} "已安装双向拖拽、剪贴板和共享盘。右键任务栏小鱼查看双向拖拽连接状态。拖拽需要用户网络，无需开启共享盘。"
LangString Clipboard ${LANG_ENGLISH} "Two-way drag and drop, clipboard and folder sharing are installed. Check the tray icon for drag and drop status. Drag and drop requires user networking and works without a shared drive."
LangString DragLink ${LANG_SIMPCHINESE} "双向拖拽"
LangString DragLink ${LANG_ENGLISH} "Two-way drag and drop"
LangString Working ${LANG_SIMPCHINESE} "正在检查显卡与网卡驱动，屏幕可能闪烁…"
LangString Working ${LANG_ENGLISH} "Checking graphics and network drivers. The screen may flicker..."
LangString Ready ${LANG_SIMPCHINESE} "VMware 显卡驱动已就绪。"
LangString Ready ${LANG_ENGLISH} "VMware display driver ready."
LangString Restart ${LANG_SIMPCHINESE} "请保存工作并重新启动 Windows。"
LangString Restart ${LANG_ENGLISH} "Save your work and restart Windows."
LangString NetFail ${LANG_SIMPCHINESE} "VirtIO 网卡驱动未就绪，请查看设备管理器。Windows 2000 请改用 RTL8139。"
LangString NetFail ${LANG_ENGLISH} "VirtIO network driver unavailable. Check Device Manager. Use RTL8139 on Windows 2000."
LangString Missing ${LANG_SIMPCHINESE} "未检测到匹配的 VMware SVGA 3D，已跳过显卡安装。"
LangString Missing ${LANG_ENGLISH} "No matching VMware SVGA 3D device. Display setup skipped."
LangString Failed ${LANG_SIMPCHINESE} "显卡驱动未就绪。请检查设备管理器和安装目录下的 aero.log。"
LangString Failed ${LANG_ENGLISH} "The display driver is unavailable. Check Device Manager and aero.log in the installation folder."
LangString Services ${LANG_SIMPCHINESE} "无法启动主题或桌面窗口管理器服务，请检查系统服务后重试。"
LangString Services ${LANG_ENGLISH} "Check the Themes and Desktop Window Manager services and retry."
LangString Basic ${LANG_SIMPCHINESE} "驱动已就绪，桌面合成仍未开启。请确认系统支持 Aero，检查高对比度设置和个性化主题。"
LangString Basic ${LANG_ENGLISH} "Driver ready, desktop composition off. Check Aero support, high contrast and the selected theme in Personalization."
LangString Retry ${LANG_SIMPCHINESE} "请重启 Windows 并重新运行 setup.exe 以完成配置。"
LangString Retry ${LANG_ENGLISH} "Restart Windows and run setup.exe again to finish configuration."
LangString DXSilent ${LANG_SIMPCHINESE} "正在安装游戏常用的 DirectX 运行库…"
LangString DXSilent ${LANG_ENGLISH} "Installing legacy DirectX game libraries..."
LangString DXRetry ${LANG_SIMPCHINESE} "DirectX 运行库安装未确认，请检查 Windows 目录中的 DXError.log 后重新运行 setup.exe。"
LangString DXRetry ${LANG_ENGLISH} "DirectX setup could not be verified. Check DXError.log in Windows and run setup.exe again."
Var DXStatus
Section "Install"
  ${If} ${AtLeastWinXP}
    InitPluginsDir
    SetOutPath "$PLUGINSDIR\DirectX"
    SetDetailsPrint listonly
    File "..\dist\directx\*.*"
    SetDetailsPrint both
    DetailPrint "$(DXSilent)"
    StrCpy $0 -1
    ClearErrors
    ExecWait '"$PLUGINSDIR\DirectX\DXSETUP.exe" /silent' $0
    ${If} ${Errors}
    ${OrIf} $0 != 0
    ${OrIfNot} ${FileExists} "$SYSDIR\d3dx9_40.dll"
      StrCpy $DXStatus "$(DXRetry)"
      DetailPrint "$DXStatus ($0)"
    ${Else}
      StrCpy $DXStatus "DirectX · OK"
    ${EndIf}
    ClearErrors
  ${EndIf}
  SetOutPath "$INSTDIR"
  ${If} ${FileExists} "$INSTDIR\SanakaTools.exe"
    ExecWait '"$INSTDIR\SanakaTools.exe" --stop'
    ; Wait until the previous process has finished releasing its executable.
    StrCpy $3 0
    ${Do}
      System::Call 'kernel32::CreateFileW(w "$INSTDIR\SanakaTools.exe", i 0x40000000, i 7, p 0, i 3, i 0, p 0) p.r4'
      ${If} $4 != -1
        System::Call 'kernel32::CloseHandle(p r4)'
        ${ExitDo}
      ${EndIf}
      Sleep 250
      IntOp $3 $3 + 1
    ${LoopUntil} $3 >= 32
  ${EndIf}
  IfFileExists "$INSTDIR\sanaka_doctor.exe" 0 +2
    ExecWait '"$INSTDIR\sanaka_doctor.exe" --stop'
  FindWindow $1 "SanakaClipboardWindow"
  ${If} $1 != 0
    SendMessage $1 0x0010 0 0 /TIMEOUT=3000
    Sleep 500
  ${EndIf}
  SetOverwrite on
  File "..\LICENSE.txt"
  CreateDirectory "$SMPROGRAMS\Sanaka Tools"
  StrCpy $ResultText "$(Clipboard)"
    File "..\dist\SanakaTools.exe"
    Delete "$INSTDIR\SanakaTools.exe.config"
    DeleteRegValue HKCU "Software\Microsoft\Windows\CurrentVersion\Run" "SanakaClipboard"
    DeleteRegValue HKCU "Software\Microsoft\Windows\CurrentVersion\Run" "SanakaDoctor"
    Delete "$SMPROGRAMS\Sanaka Tools\Sanaka Clipboard.lnk"
    Delete "$SMPROGRAMS\Sanaka Tools\Sanaka Doctor.lnk"
    Delete "$SMPROGRAMS\Sanaka Tools\Sanaka Files.lnk"
    Delete /REBOOTOK "$INSTDIR\sanaka_doctor.exe"
    Delete /REBOOTOK "$INSTDIR\sanaka_files.exe"
    Delete /REBOOTOK "$INSTDIR\sanaka_clipboard.exe"
    Delete "$INSTDIR\sanaka_doctor.exe.config"
    Delete "$INSTDIR\sanaka_files.exe.config"
    WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Run" "SanakaTools" '"$INSTDIR\SanakaTools.exe"'
    CreateShortCut "$SMPROGRAMS\Sanaka Tools\Sanaka Tools.lnk" "$INSTDIR\SanakaTools.exe" "--status"
    CreateShortCut "$SMPROGRAMS\Sanaka Tools\$(DragLink).lnk" "$INSTDIR\SanakaTools.exe" "--drag"
  ${If} ${AtLeastWin2000}
    DetailPrint "$(Working)"
    ${If} ${RunningX64}
      File "..\dist\aero\x64\drivers.exe"
      File "..\dist\aero\x64\aero.exe"
      File /r "..\dist\aero\x64\net"
      ${If} ${AtLeastWin10}
        File /r "..\dist\aero\x64\modern"
      ${EndIf}
      ${If} ${AtLeastWinVista}
        File /r "..\dist\aero\x64\video"
      ${Else}
        File /r "..\dist\aero\x64\xp"
      ${EndIf}
    ${Else}
      File "..\dist\aero\x86\drivers.exe"
      File "..\dist\aero\x86\aero.exe"
      ${If} ${AtLeastWinXP}
        File /r "..\dist\aero\x86\net"
      ${EndIf}
      ${If} ${AtLeastWinVista}
        File /r "..\dist\aero\x86\video"
      ${ElseIf} ${IsWin2000}
        File /r "..\dist\aero\x86\win2k"
      ${Else}
        File /r "..\dist\aero\x86\xp"
      ${EndIf}
    ${EndIf}
    SetOutPath "$INSTDIR"
    ExecWait '"$INSTDIR\SanakaTools.exe" --baseline'
    StrCpy $0 11
    ExecWait '"$INSTDIR\drivers.exe" /net' $0
    ${If} $0 == 3010
      SetRebootFlag true
      StrCpy $ResultText "$ResultText$\r$\n$(Restart)"
    ${ElseIf} $0 == 0
      StrCpy $ResultText "$ResultText$\r$\nVirtIO Net · OK"
    ${ElseIf} $0 != 10
      StrCpy $ResultText "$ResultText$\r$\n$(NetFail)"
    ${EndIf}
    ClearErrors
    ExecWait '"$INSTDIR\drivers.exe" /video' $0
    ${If} ${Errors}
      StrCpy $0 11
    ${EndIf}
    ${If} $0 == 0
      StrCpy $2 "$(Ready)"
    ${ElseIf} $0 == 10
      StrCpy $2 "$(Missing)"
      StrCpy $0 0
    ${ElseIf} $0 == 3010
      SetRebootFlag true
      StrCpy $2 "$(Restart)"
    ${ElseIf} $0 == 12
      StrCpy $2 "$(Services)"
    ${ElseIf} $0 == 13
      StrCpy $2 "$(Basic)"
    ${ElseIf} $0 == 14
      StrCpy $2 "$(Retry)"
    ${Else}
      StrCpy $2 "$(Failed)"
    ${EndIf}
    SetDetailsPrint both
    DetailPrint "$2"
    StrCpy $ResultText "$ResultText$\r$\n$\r$\n$2"
    SetErrorLevel $0
  ${EndIf}
  ${If} $DXStatus != ""
    StrCpy $ResultText "$DXStatus$\r$\n$ResultText"
  ${EndIf}
  ${IfNot} ${RebootFlag}
    ; Launch through the signed-in user's Explorer so shell file operations run at user privilege.
    ${If} ${AtLeastWinVista}
      Exec '"$WINDIR\explorer.exe" "$INSTDIR\SanakaTools.exe"'
    ${Else}
      Exec '"$INSTDIR\SanakaTools.exe"'
    ${EndIf}
  ${EndIf}
SectionEnd
