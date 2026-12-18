"""Check the shipped TCG engines with a disposable BIOS boot disk. Requires NASM."""
import argparse
from pathlib import Path
import subprocess as sp
import tempfile

sector = '''bits 16
org 0x7c00
    xor ax,ax
    mov ds,ax
    mov es,ax
    cld
    mov [drive],dl
    mov eax,cr0
    and eax,~12
    or eax,2
    mov cr0,eax
    mov eax,cr4
    or eax,0x600
    mov cr4,eax
    ldmxcsr [mx]
    movups xmm0,[vec]
    pshufd xmm1,xmm0,0x55
    addps xmm0,xmm1
    mulps xmm0,xmm1
    subps xmm0,xmm1
    pshufd xmm2,xmm0,0xe4
    pcmpeqd xmm2,[answer]
    pmovmskb eax,xmm2
    cmp ax,0xffff
    jne fp32
    movupd xmm0,[pair]
    addpd xmm0,xmm0
    mulpd xmm0,xmm0
    subpd xmm0,[pair]
    pcmpeqd xmm0,[expected]
    pmovmskb eax,xmm0
    cmp ax,0xffff
    jne fp64
    mov ax,0xabcd
    call write
    mov ax,0x1234
    call write
    xor ax,ax
    call fill
    mov ax,0x4200
    call disk
    mov di,0x8000
    mov cx,8192
    mov ax,0x1234
    repe scasw
    jne mismatch
    mov al,42
    jmp finish
fp32:
    mov al,2
    jmp finish
fp64:
    mov al,3
    jmp finish
mismatch:
    mov al,4
    jmp finish
fail:
    mov al,1
finish:
    cli
    out 0xf4,al
    hlt
fill:
    mov di,0x8000
    mov cx,8192
    rep stosw
    ret
write:
    call fill
    mov ax,0x4300
disk:
    mov si,dap
    mov word [si+2],32
    mov dl,[drive]
    int 0x13
    jc fail
    ret
align 16
vec: dd 1.0,2.0,3.0,4.0
answer: dd 4.0,6.0,8.0,10.0
pair: dq 1.0,2.0
expected: dq 3.0,14.0
mx: dd 0x1fa0
drive: db 0
align 4
dap: dw 16,32,0x8000,0
     dq 256
times 510-($-$$) db 0
dw 0xaa55
'''


def check(root, nasm):
    img = root/'bin/qemu-img.exe'
    bios = root/'share'
    if (bios/'qemu').exists():
        bios /= 'qemu'
    with tempfile.TemporaryDirectory() as directory:
        def run(*args):
            sp.run(args, cwd=directory, check=True, timeout=30, stdout=sp.DEVNULL)
        base = Path(directory)
        (base/'boot.asm').write_text(sector, 'ascii')
        run(nasm, '-f', 'bin', 'boot.asm', '-o', 'disk.raw')
        raw = base/'disk.raw'
        with raw.open('ab') as f:
            f.truncate(4194304)
        # Allocate the target cluster before snapshotting to exercise both
        # copy-on-write (first write) and exclusive overwrite (second write).
        with raw.open('r+b') as f:
            f.seek(131072)
            f.write(b'\xa5' * 16384)
        want = bytearray(raw.read_bytes())
        want[131072:147456] = b'\x34\x12' * 8192
        for folder in ['bin', 'vmvga']:
            exe = root/folder/'qemu-system-x86_64.exe'
            for bus in ['ide', 'sata', 'scsi']:
                run(img, 'convert', '-f', 'raw', '-O', 'qcow2', 'disk.raw', 'test.qcow2')
                run(img, 'snapshot', '-c', 'before', 'test.qcow2')
                opts = ['-machine', 'q35' if bus == 'sata' else 'pc']
                if bus == 'scsi':
                    opts += ['-device', 'mptsas1068,id=hba', '-device',
                             'scsi-hd,bus=hba.0,drive=drive0,bootindex=1']
                iface = 'none' if bus == 'scsi' else 'ide'
                rc = sp.run([exe, '-L', bios, '-accel', 'tcg', '-display', 'none',
                             '-nic', 'none', '-no-reboot', '-device',
                             'isa-debug-exit,iobase=0xf4,iosize=4', '-drive',
                             f'file=test.qcow2,format=qcow2,if={iface},id=drive0', *opts],
                            cwd=directory, timeout=25).returncode
                if rc != 85:
                    raise RuntimeError(f'{folder}/{bus} boot test failed, exit {rc}')
                run(img, 'check', 'test.qcow2')
                run(img, 'convert', '-O', 'raw', 'test.qcow2', 'verify.raw')
                if (base/'verify.raw').read_bytes() != want:
                    raise RuntimeError(f'{folder}/{bus} read-back mismatch')
                run(img, 'snapshot', '-a', 'before', 'test.qcow2')
                run(img, 'check', 'test.qcow2')
                run(img, 'convert', '-O', 'raw', 'test.qcow2', 'restored.raw')
                if (base/'restored.raw').read_bytes() != raw.read_bytes():
                    raise RuntimeError(f'{folder}/{bus} snapshot mismatch')
                print(folder, bus, 'SSE, QCOW2, read-back and snapshot restore passed', flush=True)


if __name__ == '__main__':
    parser = argparse.ArgumentParser()
    parser.add_argument('root', type=Path)
    parser.add_argument('--nasm', default='nasm')
    args = parser.parse_args()
    check(args.root.resolve(), args.nasm)
