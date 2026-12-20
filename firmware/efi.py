"""Build IA32/X64 EFI applications with clang, lld and GNU-EFI 3.0.18 headers."""
import os, subprocess, tempfile, struct
from pathlib import Path

root = Path(__file__).resolve().parent

def build(lang, atlas, art, glyphs):
    headers = Path(os.environ.get('GNU_EFI_INCLUDE', root.parent/'release/gnu-efi-3.0.18/inc'))
    with tempfile.TemporaryDirectory() as work:
        obj = Path(work)/'efi.obj'
        (Path(work)/'glyphs.bin').write_bytes(glyphs)
        with open(Path(work)/'resources.h','w') as f:
            f.write('extern const unsigned char sn_glyphs[] __asm__("sn_glyphs");\n')
            f.write(r'__asm__(".pushsection .rdata,\"dr\"\nsn_glyphs:\n.incbin \"glyphs.bin\"\n.popsection");'+'\n')
            for name, data in [('atlas',atlas),('splash',art)]:
                f.write('static const unsigned char sn_'+name+'[] __attribute__((aligned(8))) = {')
                for i in range(0,len(data),256): f.write(','.join(map(str,data[i:i+256]))+',\n')
                f.write('};\n')
        for arch,machine in [('i386','x86'),('x86_64','x64')]:
            dest=root/f'sanaka-{arch}-{lang}.efi'
            subprocess.run(['clang','--target='+arch+'-windows-gnu','-O3','-ffreestanding','-fno-stack-protector',
                '-mno-red-zone','-mno-stack-arg-probe','-fshort-wchar','-DGNU_EFI_USE_MS_ABI','-I',headers,'-I',work,
                '-c',root/'efi.c','-o',obj],check=True,cwd=work)
            subprocess.run(['ld.lld.exe' if os.name=='nt' else 'ld.lld','-flavor','link','/machine:'+machine,'/entry:efi_main','/subsystem:efi_application',
                '/filealign:4096','/nodefaultlib','/timestamp:0','/out:'+str(dest),obj],check=True)
            # QEMU's x86 direct boot transport expects a Linux setup header.
            # OVMF reads the unmodified PE sections via fw_cfg and executes StartImage.
            pe=bytearray(dest.read_bytes())
            start=struct.unpack_from('<I',pe,60)[0]
            assert not any(pe[3072:4096])
            pe[1024:4096]=pe[start:start+3072]
            pe[start:1024]=bytes(1024-start)
            struct.pack_into('<I',pe,60,1024)
            pe[0x1f1]=7
            pe[0x202:0x206]=b'HdrS'
            struct.pack_into('<H',pe,0x206,0x20b)
            pe[0x211]=1
            dest.write_bytes(pe)
