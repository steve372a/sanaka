# Shared by the normal and SVGA builds in MSYS2 UCRT64. Keep the exact
# libusb revision for the Windows DEVINST mapping used by usb-devices.c.
sanaka_windows_usb() {
    local root="$1" target="$2" src="$1/libusb-1.0.29/libusb"
    mkdir -p "$root/pkgconfig" "$target/bin" "$target/licenses"
    if [[ ! -f $src/libusbi.h ]]; then
        curl -fLsS --retry 3 -o "$root/libusb.zip" https://codeload.github.com/libusb/libusb/zip/refs/tags/v1.0.29
        echo "f3d18a4f0c617bd3da0b9a4f70db0397744e0c15c05b709b4de40bef5d57d4b2  $root/libusb.zip" | sha256sum -c -
        python -m zipfile -e "$root/libusb.zip" "$root"
    fi
    (
        cd "$root"
        printf '%s\n' '#define DEFAULT_VISIBILITY' '#define ENABLE_LOGGING 1' '#define PLATFORM_WINDOWS 1' '#define PRINTF_FORMAT(a,b)' > config.h
        units=(core descriptor hotplug io sync strerror os/windows_common os/windows_usbdk os/windows_winusb os/events_windows os/threads_windows)
        local unit objects=() flags=(-O2 -I. -I"$src" -I"$src/os")
        for unit in "${units[@]}"; do
            gcc "${flags[@]}" -c "$src/$unit.c" -o "${unit##*/}.o"
            objects+=("${unit##*/}.o")
        done
        ar rcs libusb-1.0.a "${objects[@]}"
        gcc "${flags[@]}" -static -s "$repo/scripts/usb-devices.c" libusb-1.0.a -lsetupapi -lcfgmgr32 -lole32 -ladvapi32 -o "$target/bin/sanaka-usb.exe"
        cp "$src/../COPYING" "$target/licenses/libusb.txt"
        cat > pkgconfig/libusb-1.0.pc <<EOF
Name: libusb-1.0
Description: libusb Windows backend
Version: 1.0.29
Libs: -L$(cygpath -m "$root") -lusb-1.0 -lsetupapi -lcfgmgr32 -lole32 -ladvapi32
Cflags: -I$(cygpath -m "$src")
EOF
    )
    export PKG_CONFIG_PATH="$(cygpath -m "$root/pkgconfig")${PKG_CONFIG_PATH:+;$PKG_CONFIG_PATH}"
}
