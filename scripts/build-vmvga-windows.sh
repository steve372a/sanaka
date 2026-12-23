#!/usr/bin/env bash
# Run in MSYS2 UCRT64, with the ordinary Sanaka QEMU distribution in qemu/win.
# pacman -S --needed git make patch diffutils perl mingw-w64-ucrt-x86_64-{gcc,pkgconf,python,python-pip,python-wheel,meson,ninja,glib2,pixman,libpng,libslirp,dtc,zlib,libjpeg-turbo,libepoxy,nasm}
set -euo pipefail
[[ ${MSYSTEM:-} == UCRT64 ]] || { echo 'Use the MSYS2 UCRT64 shell.' >&2; exit 1; }
repo=$(cd "$(dirname "$0")/.." && pwd)
out="$repo/qemu/win/vmvga"
source "$repo/scripts/lib/windows-usb.sh"
sanaka_windows_usb "$repo/release/usb-win" "$repo/release/qemu/win"
mkdir -p "$repo/release/aero-build/perf"
cd "$repo/release/aero-build"

source "$repo/scripts/lib/qemu-source.sh"
sanaka_qemu_source qemu-src
checkout vmvga qemus/qemu-vmvga d5bb723f0f152440daf4e9dbc8c7568f6d40be4c
checkout y2k AhayriSG/Y2KBox 6a6e6f0bee110687fda88247b4c9ed6741810ec6
checkout vgpu BirchWoodGod/svga-vgpu a44d220cb476b6f6bec2d7526a7eb949b91cd88c
if ! grep -q 'VMware SVGA 3D could not initialize' qemu-src/hw/display/vmware_vga.c; then
    python "$repo/scripts/prepare-vmvga.py" "$PWD"
fi
python "$repo/scripts/prepare-vnc.py" "$PWD/qemu-src"
python "$repo/scripts/prepare-performance.py" "$PWD/qemu-src"
python "$repo/scripts/prepare-sanakagl.py" "$PWD/qemu-src" windows
python "$repo/scripts/prepare-windows-media.py" "$PWD/qemu-src"
python "$repo/sanakagl/build.py" windows "$PWD/sanakagl" "$out"
cd perf
if [[ ! -f build.ninja ]] || ! grep -q '^#define CONFIG_USB_LIBUSB' config-host.h; then
    ../qemu-src/configure --target-list=x86_64-softmmu --enable-libusb --enable-tcg --enable-vnc \
        --enable-pixman --enable-slirp --disable-sdl --disable-gtk --disable-docs \
        --disable-guest-agent --disable-tools --disable-werror --disable-rust \
        --disable-debug-info --disable-plugins --disable-download --enable-whpx \
        --disable-opengl --disable-virglrenderer --disable-gio --disable-capstone \
        --audio-drv-list=dsound --extra-cflags=-O2
fi
exe=qemu-system-x86_64.exe
ninja -j"${JOBS:-8}" "$exe"
case "${SANAKA_PGO:-off}" in
    train) python "$repo/scripts/performance/windows-pgo.py" train --build .; exit 0 ;;
    use) python "$repo/scripts/performance/windows-pgo.py" use --build .; exe=sanaka-pgo.exe ;;
    off) ;;
    *) echo 'SANAKA_PGO must be train, use or off' >&2; exit 1 ;;
esac
mkdir -p "$out/licenses"
cp "$exe" "$out/qemu-system-x86_64.exe"
ldd "$exe" | awk '$3 ~ /^\/ucrt64\/bin\// {print $3}' | while read -r dll; do
    cp "$dll" "$out/"
    pkg=$(pacman -Qqo "$dll")
    license="/ucrt64/share/licenses/${pkg#mingw-w64-ucrt-x86_64-}"
    if [[ -d $license ]]; then cp -r "$license" "$out/licenses/"; fi
done
cp ../qemu-src/COPYING "$out/licenses/QEMU.txt"
cp ../vmvga/license.md "$out/licenses/qemu-vmvga.md"
cp ../y2k/LICENSE "$out/licenses/Y2KBox.txt"
cp ../vgpu/LICENSE "$out/licenses/svga-vgpu.txt"
PATH=/usr/bin:/c/Windows/System32 "$out/qemu-system-x86_64.exe" -device vmvga,help
PATH=/usr/bin:/c/Windows/System32 "$out/qemu-system-x86_64.exe" -accel help | grep -qw whpx
