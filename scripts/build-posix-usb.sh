#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")"
pkg_config="${PKG_CONFIG:-pkg-config}"
"$pkg_config" --exists libusb-1.0 || { echo 'Missing libusb-1.0 development files' >&2; exit 1; }
read -r -a flags <<< "$("$pkg_config" --cflags --libs libusb-1.0)"
if [[ -n ${2:-} ]]; then
  triple="$("${CC:-cc}" -dumpmachine)"
  case "$2:$triple" in
    x64:x86_64-*linux*|arm64:aarch64-*linux*) ;;
    *) echo "Expected Linux $2, got $triple. Set CC and PKG_CONFIG for the target architecture." >&2; exit 1 ;;
  esac
fi
if [[ $(uname -s) == Darwin ]]; then
  flags+=(-Wl,-headerpad_max_install_names)
fi
"${CC:-cc}" -std=c11 -O2 -Wall -Wextra usb-devices-posix.c "${flags[@]}" -o "$1"
