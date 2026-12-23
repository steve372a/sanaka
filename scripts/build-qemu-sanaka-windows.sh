#!/usr/bin/env bash
# MSYS2 UCRT64. Package the ordinary and SVGA engines together.
set -euo pipefail
[[ ${MSYSTEM:-} == UCRT64 ]] || { echo 'Use the MSYS2 UCRT64 shell.' >&2; exit 1; }
repo=$(cd "$(dirname "$0")/.." && pwd)
root="$repo/release/display60"
src="$root/qemu"
out="$repo/release/qemu/win"
stock="$repo/qemu/win"
source "$repo/scripts/lib/windows-usb.sh"
sanaka_windows_usb "$repo/release/usb-win" "$out"
source "$repo/scripts/lib/qemu-source.sh"
if [[ ! -e $src || -d $src/.git ]]; then sanaka_qemu_source "$src"; fi
python "$repo/scripts/prepare-vnc.py" "$src"
python "$repo/scripts/prepare-performance.py" "$src"
mkdir -p "$root/obj" "$out/bin" "$out/licenses" "$out/vmvga"
cd "$root/obj"
if [[ ! -f build.ninja ]] || ! grep -q '^#define CONFIG_USB_LIBUSB' config-host.h; then
    ../qemu/configure --target-list=x86_64-softmmu,i386-softmmu,aarch64-softmmu,arm-softmmu,riscv64-softmmu,ppc-softmmu,ppc64-softmmu \
        --enable-libusb --enable-tcg --enable-whpx --enable-vnc --enable-pixman --enable-slirp \
        --enable-fdt=system --disable-sdl --disable-gtk --disable-docs --disable-guest-agent \
        --disable-werror --disable-rust --disable-debug-info --disable-plugins --disable-download \
        --disable-opengl --disable-virglrenderer --disable-gio --disable-capstone \
        --audio-drv-list=dsound --extra-cflags=-O2
fi
bins=(qemu-system-{x86_64,i386,aarch64,arm,riscv64,ppc,ppc64}.exe qemu-img.exe)
ninja -j"${JOBS:-8}" "${bins[@]}"
cp "${bins[@]}" "$out/bin/"
cp -r "$stock/share" "$stock/lib" "$out/"
cp -r "$stock/vmvga/." "$out/vmvga/"
PATH=/usr/bin:/c/Windows/System32 "$out/vmvga/qemu-system-x86_64.exe" -accel help | grep -qw whpx
cp "$src/COPYING" "$out/licenses/QEMU.txt"
for exe in "${bins[@]}"; do ldd "$exe"; done | awk '$3 ~ /^\/ucrt64\/bin\// {print $3}' | sort -u | while read -r dll; do
    cp "$dll" "$out/bin/"
    pkg=$(pacman -Qqo "$dll")
    license="/ucrt64/share/licenses/${pkg#mingw-w64-ucrt-x86_64-}"
    if [[ -d $license ]]; then cp -r "$license" "$out/licenses/"; fi
done
for exe in "${bins[@]}"; do PATH=/usr/bin:/c/Windows/System32 "$out/bin/$exe" --version; done
PATH=/usr/bin:/c/Windows/System32 "$out/vmvga/qemu-system-x86_64.exe" -device vmvga,help
