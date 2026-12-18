#!/bin/bash
set -euo pipefail

source "$(cd "$(dirname "$0")" && pwd)/lib/i18n.sh"
sanaka_load_i18n

if [[ "${1:-}" == "" ]]; then
  sanaka_printf_ln "common.usage_build_qemu" "$0" >&2
  exit 1
fi

SOURCE_DIR="$(cd "$1" && pwd)"
python3 "$(cd "$(dirname "$0")" && pwd)/prepare-vnc.py" "$SOURCE_DIR"
python3 "$(cd "$(dirname "$0")" && pwd)/prepare-performance.py" "$SOURCE_DIR"
BUILD_DIR_NAME="${2:-build-sanaka}"
[[ -n $BUILD_DIR_NAME && $BUILD_DIR_NAME != */* && $BUILD_DIR_NAME != . && $BUILD_DIR_NAME != .. ]] || exit 1
BUILD_DIR="$SOURCE_DIR/$BUILD_DIR_NAME"

TARGETS="x86_64-softmmu,i386-softmmu,aarch64-softmmu,arm-softmmu,riscv64-softmmu,ppc-softmmu,ppc64-softmmu"

mkdir -p "$BUILD_DIR"
cd "$BUILD_DIR"

FDT_FLAGS=(--extra-ldflags=-Wl,-headerpad_max_install_names)
if command -v brew >/dev/null && FDT_PREFIX=$(brew --prefix dtc); then
  FDT_FLAGS+=("--extra-cflags=-I$FDT_PREFIX/include" "--extra-ldflags=-L$FDT_PREFIX/lib")
fi

"$SOURCE_DIR/configure" \
  "${FDT_FLAGS[@]}" \
  --target-list="$TARGETS" \
  --enable-vnc \
  --enable-pixman \
  --enable-fdt=system \
  --disable-rust \
  --disable-plugins \
  --disable-download \
  --disable-werror \
  --disable-docs \
  --disable-gtk \
  --disable-sdl \
  --disable-cocoa \
  --disable-curses \
  --disable-opengl \
  --disable-spice \
  --disable-spice-protocol \
  --disable-vde \
  --disable-libiscsi \
  --disable-libssh \
  --disable-libusb \
  --disable-usb-redir \
  --disable-gnutls \
  --disable-curl \
  --disable-capstone \
  --disable-guest-agent \
  --enable-slirp \
  --audio-drv-list=coreaudio

make -j"$(sysctl -n hw.logicalcpu)"
mkdir -p "$BUILD_DIR/share"
if [[ ! -e "$BUILD_DIR/share/qemu" ]]; then
  ln -s "$SOURCE_DIR/pc-bios" "$BUILD_DIR/share/qemu"
fi

echo
sanaka_log "build_qemu.built_in" "$BUILD_DIR"
sanaka_log "build_qemu.key_binaries"
find "$BUILD_DIR" -maxdepth 1 \( -name 'qemu-system-*-unsigned' -o -name 'qemu-img' \) | sort
