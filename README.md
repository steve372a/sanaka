<div align="center">

* 为了减少本人面对 issue 和 PR 的压力，和为了更好的交流以及闲聊，吾建立了全新的 QQ 交流群：群号620716912。在群里时效性能够得到很大的保障，新的 issue 可能吾就不再查阅了（仍然可以过提交，可能需要在群里提醒我，我仍会看的，不群里直接说问题可能更省时间），外国的朋友们可以发送到吾的邮箱 steve372@foxmail.com（偶尔查阅）。一切关于 Sanaka 的问题都可以在群里询问。非常抱歉！感谢你的支持~


<img src="./assets/icons/fish.png" width="200">

# Sanaka

精致 QEMU 虚拟机管理软件前端

![License: GPL2](https://img.shields.io/badge/License-GPL2-yellow.svg)
[![Platform](https://img.shields.io/badge/OS-macOS%2FWindows%2FLinux%2FAndroid-blue)](https://github.com/steve372a/pier)
[![Version](https://img.shields.io/badge/version-0.9.0(beta)-brightgreen)]()
[![Stars](https://img.shields.io/github/stars/steve372a/sanaka?style=social)]()

<img src="https://github.com/steve372a/steve372a/blob/d24cd56bc94603d110d073b61457ceec23c531af/diandianmagic.png" alt="diandianearth.png" width="100">

![](assets/pictures/consoles.png)

</div>

<font color=red>WARNING：目前 Sanaka 还是早期测试版，可能有 BUG。</font>

## 💗特点

| 超级跨平台！ | 统一界面 | 内置显示器 | 支持增强工具 |
| --- | --- | --- | --- |
| 支持 macOS/Linux/Windows/Android | 桌面端通过 Electron 实现界面统一 | 内置 noVNC 并突破声音传输限制 | 只需安装Sanaka增强功能包，就能支持双方剪贴板共享 |

## 支持系统

| macOS | Windows | Linux | Android |
| --- | --- | --- | --- |
| 至少 macOS 15 Sequoia & Apple Silicon | 至少 Windows 10 | 建议 QEMU 版本 >= 8.2.0 | Android 9 ARM64+ |

## 🚀 快速上手

前往 [Releases](https://github.com/steve372a/sanaka/releases) 下载最新版适合您系统的包。

**Linux 版本需要安装以下依赖：**

```
sudo apt install qemu-system qemu-utils ovmf qemu-block-extra
```
# 全新功能！！

## 支持 Android

Sanaka 现在支持 Android 版本了，在 Releases 下载。

## 新时代 BIOS

将黑秃秃的 SeaBIOS 界面换上了精致的 UI，不单单只是 UI...

| Legacy BIOS · 中文 | UEFI · 英文 |
| --- | --- |
| ![Sanaka 中文开机画面和 F2、F12 按键提示](assets/pictures//boot.png) | ![Sanaka UEFI 英文开机画面](assets/pictures//uefi.png) |

Sanaka 支持 F2、F12 菜单

| F12 · 启动菜单 | F2 · 调整开机画面和动画 |
| --- | --- |
| ![一次性启动菜单中的光盘、硬盘和软盘](assets/pictures/bios-f12.png) | ![UEFI 设置的杂项页](assets/pictures/uefi-f2.png) |

F2 支持第一启动项，虚拟机信息，设置临时时间和性能测试。

![](assets/pictures/bios-f2-1.png)
![](assets/pictures/bios-vminfo.png)

## Vulkan & OpenGL(实验性) vmvga 3D显卡支持

* 需要安装增强功能包，参见教程：[安装增强功能包](./docs/guides/安装增强包.md)

Sanaka 自研的 SanakaGL 可在 OpenGL 设备里也能启用 3D 显卡功能(实验性,不稳定)。
只需安装 Sanaka 增强功能程序，不需要复杂的安装驱动，就可以支持让 Windows 7 Aero 正常运作：
* 若要启用 Aero 功能，在安装 Sanaka 增强功能包的时候，请确保显卡为 **VMware SVGA 3D。**
* 未来也许会开发 **Sanaka Graphics 3D** 显示卡，敬请期待。

![](assets/pictures/aerowin.png)

## 更棒的性能

安卓设备下 Sanaka 可以尝试使用全部的核心来运行虚拟机，而且 Sanaka 优化了 **QEMU 的磁盘速度**、**TCG 翻译**等方面，现在 Sanaka 的开机速度相较于移动端其他虚拟机的提升最高可达 **30-40 %**

* 并不能确保在所有场景下，Sanaka 都能提升最高 30-40%，但整体上通常会更快。

![](assets/pictures/performance.png)
![](assets/pictures/win7-boot.png)

## 双向拖拽

* 需要安装增强功能包，参见教程：[安装增强功能包](./docs/guides/安装增强包.md)

在桌面端 Sanaka，只要安装了 **Sanaka 增强功能**，就可以支持虚拟机与宿主机之间的文件双向拖拽。

- **移动端并不支持此功能**
- Windows 来宾需安装最新版增强功能。Linux 宿主机拖出文件需要 FUSE 3，macOS 的 Finder 拖出仍待实机验证。

![](assets/pictures/drag.gif)

## 分区与磁盘管理

Sanaka 的镜像管理现在内置了一个 Linux 微型系统，现在，镜像管理不仅可以管理镜像的大小、格式、压缩状况了，现在还可以直接在宿主机**管理镜像的分区**，直接格式化磁盘，导出镜像内部的文件等。

![](assets/pictures/pm.png)

# 旧功能

## 共享剪贴板

* 需要安装增强功能包，参见教程：[安装增强功能包](./docs/guides/安装增强包.md)

Sanaka 支持剪贴板共享功能，不需要 SPICE、GTK 等特定限制，只需安装 Sanaka 增强功能包，就能支持双方剪贴板共享。
支持 Windows XP 及以上、主流 Linux 发行版的剪贴板共享，开箱即用。

![](./assets/pictures/clipboard-linux.png)


**在那遥远的蓝色天国，只有遍地旷野，无限自由，无视一切尘埃。花朵开满山野，天空寄托着远方孩子的思念，光芒照耀世间万物之一切。**

**—— Sanakaprix Sanaka 共享剪贴板寄语**

**剪贴板让我们相连结，相互传递爱与希望，相互感受未来天空。**


## 📦 源码构建

请使用 Node.js 22。在项目目录执行 `npm run assets:restore`，从对应的 GitHub Release 取回增强功能 ISO 和安装程序并校验 SHA-256。常规打包缺少 ISO 时会自动获取。`release/` 仅用于本地构建，不提交到 Git。

参见 [从零开始的构建指南](./docs/guides/从零开始的构建指南.md)

我为您提供了快速工具！
您可以在本地快速上手：

```
git clone https://github.com/steve372a/sanaka.git
cd sanaka
bash start.sh
```

<div align="center">
<img src="./assets/pictures/startsh-linux.png" >
</div>

**从源码打包全流程（macOS）：**

* 创建一个目录
* 输入 `git clone https://github.com/steve372a/sanaka.git` 
* `cd sanaka`进入目录，然后输入`bash start.sh`：

![](./assets/pictures/startsh-macos.png)

* 选择第一步，Sanaka 将为你自动配置好 Sanaka 需要的环境，包括 npm install 等。

## 📚 文档入口

- [从零开始的构建指南](./docs/guides/从零开始的构建指南.md)
- [给人的构建方法](./docs/guides/给人的构建方法.md)
- [安装增强功能包](./docs/guides/安装增强包.md)
- [感想](./docs/journal/感想.md)

## 🩺 环境修复

建议你直接运行：

```bash
bash scripts/doctor.sh
```

它会测速多个 npm / Electron 镜像，确认后帮你切换，并自动尝试修复依赖与构建问题。

## Sanaka 的内部...

<div align="center">
<img src="./assets/icons/sanakafishpackage.png" width="200">
</div>

这是 **Sanaka SVM/SAKA 格式的机器包**：点击后，Sanaka就会立刻配置好虚拟机。

## 开发模型

Vibe Coding 开发，使用 Codex 软件作为 Agent

前端：Kimi/Gemini

后端：GPT (ChatGPT)

## 许可证

<div align="center">

<img src="./assets/pictures/md1.png" width="800">

</div>
