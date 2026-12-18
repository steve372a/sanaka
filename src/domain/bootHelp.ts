// SeaBIOS cdrom_boot() returns hexadecimal El Torito validation errors.
const optical: Record<string, [string, string]> = {
  '1': ['找不到光驱。请检查虚拟机是否已添加光驱。', 'The optical drive was not detected. Check that the VM has an optical drive.'],
  '3': ['读不到光盘启动记录。通常是光驱里没有光盘。请挂载可启动的 ISO。如果已经挂载，请检查文件是否完整、是否还能访问。', 'The boot record could not be read. The drive is often empty. Insert a bootable ISO, or check that the selected file is intact and accessible.'],
  '4': ['光盘中预期的位置没有启动记录。普通数据光盘无法启动系统，请换用支持传统 BIOS 启动的安装光盘。', 'The expected sector does not contain a boot record. Use an installation disc that supports Legacy BIOS boot.'],
  '5': ['光盘缺少有效的 El Torito 启动标识。请检查是否选错了镜像，或改用支持传统 BIOS 启动的 ISO。', 'The El Torito boot identifier is missing or invalid. Check that you selected a Legacy BIOS bootable ISO.'],
  '7': ['无法读取光盘的启动目录。请检查镜像是否完整，必要时重新获取安装镜像。', 'The boot catalog could not be read. Verify the ISO or obtain a fresh copy.'],
  '8': ['光盘启动目录的头部无效。请换用启动目录完整的安装镜像。', 'The boot catalog header is invalid. Try an intact bootable ISO.'],
  '9': ['默认启动项不适用于 x86 传统 BIOS。请确认系统架构和引导方式，若镜像仅支持 UEFI，请使用对应架构的 UEFI。', 'The default entry does not target x86 Legacy BIOS. Check the architecture and use matching UEFI firmware for a UEFI-only image.'],
  a: ['光盘启动目录的验证标记无效。请校验 ISO 或换用原始安装镜像。', 'The boot catalog validation signature is invalid. Verify the ISO or use the original installation image.'],
  b: ['光盘默认启动项未标记为可启动。请检查镜像支持的启动方式，并选择可启动的安装介质。', 'The default catalog entry is not marked bootable. Check the boot mode and choose bootable installation media.'],
  c: ['找到了启动目录，但读不到其中指定的启动映像。请检查 ISO 是否损坏或下载不完整。', 'The boot catalog was found, but its boot image could not be read. Check for a damaged or incomplete ISO.'],
  d: ['这张光盘需要模拟软盘或硬盘，当前固件无法提供所需的模拟方式。请换用无需模拟的启动光盘。', 'The disc requires unavailable floppy or hard disk emulation. Try a no-emulation boot disc.'],
  x: ['光盘引导失败。请检查安装镜像的完整性和引导方式。', 'Optical boot failed. Verify the ISO and the boot mode.'],
};

export function explainBoot(code: string, zh: boolean) {
  const text = (cn: string, en: string) => zh ? cn : en;
  const cd = text('光盘', 'CD/DVD'), hd = text('硬盘', 'Hard disk'), fd = text('软盘', 'Floppy disk');
  if (optical[code]) return [cd + (code === 'x' ? '' : ` · 000${code}`), optical[code][zh ? 0 : 1]];
  switch (code) {
    case 'I': case 'J': case 'K': case 'U': return [({ I:fd, J:hd, K:cd, U:'USB' })[code], text('UEFI 未找到可读取的引导文件系统。新建空盘需要先安装系统。如果系统是用传统 BIOS 安装的，请切回传统 BIOS。安装光盘需支持所选架构的 UEFI 启动。', 'UEFI found no readable boot filesystem. Install an OS on a blank disk. For a Legacy BIOS installation, switch back to Legacy BIOS. Installation media must support the selected UEFI architecture.')];
    case 'h': return [hd, text('无法读取硬盘的第一个扇区。请检查系统盘是否已连接、镜像是否可用，以及磁盘控制器是否与原配置一致。', 'The first sector could not be read. Check that the system disk is attached, accessible and connected to the expected controller.')];
    case 'H': return [hd, text('硬盘能读取，但没有有效的启动签名。新建空盘需要先用安装光盘安装系统。已有系统请检查引导方式，修复前先备份镜像。', 'The disk is readable but has no valid boot signature. Install an OS on a blank disk. For an existing system, check the boot mode and back up the image before repairing it.')];
    case 'f': return [fd, text('无法读取软盘。软驱可能是空的。如果要从软盘启动，请插入可读的启动软盘镜像。', 'The floppy drive may be empty or unreadable. Insert a bootable floppy image if you intend to boot from it.')];
    case 'F': return [fd, text('软盘缺少有效的启动签名。请换用可启动的软盘镜像。', 'The floppy has no valid boot signature. Choose a bootable floppy image.')];
    case 'r': return [text('扩展 ROM', 'Option ROM'), text('扩展 ROM 没有启动系统。如果尝试网络启动，请检查网卡、网络连接和引导服务器。', 'The option ROM did not start an OS. For network boot, check the adapter, network and boot server.')];
    case 'i': case 'j': case 'k': case 'u': return [({ i:fd, j:hd, k:cd, u:'USB' })[code], text('UEFI 未检测到介质。请连接可启动的系统盘或安装镜像，并确认其支持当前 UEFI 架构。', 'UEFI detected no media. Attach a system disk or installation image that supports this UEFI architecture.')];
    default: return [text('启动设备', 'Boot device'), text('没有找到可启动的设备。请连接系统盘或安装光盘，再检查启动顺序和引导方式。', 'No bootable device was found. Attach a system disk or installer, then check the boot order and firmware mode.')];
  }
}
