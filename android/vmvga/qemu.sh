#!/usr/bin/env bash
# Called by build.py in the dedicated Android staging directory under MSYS2 UCRT64.
set -eu
script=$(realpath "$0")
base=$(pwd -W)
export PATH="/ucrt64/bin:$PWD/android-ndk-r28c/toolchains/llvm/prebuilt/windows-x86_64/bin:/usr/bin:$PATH"
unset PYTHONPATH
export PKG_CONFIG_LIBDIR="$base/prefix/lib/pkgconfig" PKG_CONFIG_PATH="" PKG_CONFIG=pkgconf
export AR=llvm-ar AS=llvm-as RANLIB=llvm-ranlib OBJCOPY=llvm-objcopy NM=llvm-nm STRIP=llvm-strip READELF=llvm-readelf LD=ld.lld
export CC='clang --target=aarch64-linux-android30' CXX='clang++ --target=aarch64-linux-android30'
build=build-multi
# All guest systems share the same QEMU revision, TCG options and Android patches.
arches=(x86_64 i386 aarch64 arm riscv64 ppc ppc64)
targets=$(IFS=,; echo "${arches[*]/%/-softmmu}")
mkdir -p "$build"
cd "$build"
if [ ! -e build.ninja ] || ! cmp -s "$script" .sanaka-config; then
 $CC -I../jmp -c ../jmp/setjmp.S -o jmp.o
 llvm-ar rcs libajmp.a jmp.o
 # Bionic supplies the POSIX timer API in libc. Termux supplies shm_open in oslib-posix.
 llvm-ar rcs librt.a
 ../qemu/configure --cross-prefix= --host-cc="$(cygpath -m /ucrt64/bin/gcc.exe)" --cc="$CC" --cxx="$CXX" --target-list="$targets" --without-default-features --enable-tools --enable-tcg --enable-qcow1 --enable-qed --enable-vdi --enable-vmdk --enable-vpc --enable-zstd --enable-vnc --enable-pixman --enable-slirp --enable-fdt=system --enable-coroutine-pool --disable-werror --disable-rust --disable-docs --disable-debug-info --disable-download --disable-stack-protector --enable-pie --extra-cflags="-O3 -I$base/prefix/include -D__TERMUX__ -include android/api-level.h" --extra-ldflags="-L$base/prefix/lib -L$base/$build -lajmp -landroid-shmem -llog -ldl -Wl,-z,max-page-size=16384" >../config-arm64.log 2>&1 || { tail -24 ../config-arm64.log; exit 1; }
 cp "$script" .sanaka-config
fi
ninja -j"${JOBS:-12}" qemu-img "${arches[@]/#/qemu-system-}"
llvm-strip -o ../libqemu-img.so qemu-img
for arch in "${arches[@]}"; do
 llvm-strip -o "../libqemu-system-$arch.so" "qemu-system-$arch"
done
# Remove the cross-build host's drive letter and library path from the ELF RUNPATH.
python - "${arches[@]}" <<'PY'
import sys
from pathlib import Path
from mesonbuild.scripts.depfixer import fix_elf
lib = Path('../prefix/lib').resolve().as_posix().encode()
fix_elf('../libqemu-img.so', set(lib.split(b':')), b'', verbose=False)
for arch in sys.argv[1:]:
    fix_elf(f'../libqemu-system-{arch}.so', set(lib.split(b':')), b'', verbose=False)
PY
