# sanaka-tools

`sanaka-tools` 是 Sanaka 的客户机增强工具项目。

Windows 2000 到 Windows 11 使用同一份原生 Win32 客户端，不依赖 .NET Framework。登录时 Doctor 每次开机检查一次驱动。右键任务栏小鱼可以关闭开机检查或手动检查。安装程序只为匹配的设备安装驱动，保留 Windows 驱动签名检查。Windows 7 还会尝试启用 Aero。

实时共享使用 COM1 和 Windows 的本地临时目录，无需网卡。登录 Windows 后在 Sanaka 中开启共享，资源管理器将显示一个新盘符，优先使用 S:。默认双向同步，删除也会同步。请等待传输完成再断开。异常中断时，未清理的副本位于 Windows 的 %TEMP% 下以 Sanaka- 开头的目录。请为两端预留所需空间。

无法连接增强功能时可以手动选择共享 U 盘。先安全弹出，再在 Sanaka 断开以同步文件。FAT32 单文件须小于 4 GiB。宿主和客体同时修改过的文件将另存冲突副本。Windows 2000 没有随附的 NetKVM 驱动，可选择 RTL8139。双向拖放仍需用户网络。

## 构建

设置 `SANAKA_VMWARE_PACKAGES` 指向本地驱动缓存目录。将 Fedora virtio-win 0.1.173-2 光盘的 NetKVM 目录复制到缓存根目录，将 0.1.266-1 光盘的 NetKVM 和 virtio-win_license.txt 放入缓存下的 modern 目录。构建脚本校验签名目录并提取原厂 VMware Tools 9.4.10 和 Microsoft Update Catalog 9.17.11.4 的显示驱动。请确认第三方驱动的使用和再分发许可。

使用带 GCC、G++、windres 的 32 位 MinGW、NSIS 和 Windows PowerShell 执行 `scripts/build-installer-xp.ps1`，再用安装了 pycdlib 的 Python 执行 `scripts/build-iso.py`。桌面宿主机专用的文件选择助手由 .NET 编译器单独生成，不放入客户机光盘。

## 安装器

NSIS 脚本：

```text
sanaka-tools/installer/sanaka-tools.nsi
```

目标输出：

```text
sanaka-tools/dist/setup.exe
```
