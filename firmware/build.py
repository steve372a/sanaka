"""Build Sanaka's two PC BIOS ROMs with Python 3, Pillow, git and SeaBIOS build tools."""
from pathlib import Path
import itertools
import struct
import subprocess
import sys
import os
import shutil
import tempfile
import urllib.request
from art import artwork, translations, info_glyphs

from PIL import Image, ImageDraw, ImageFont
from efi import build as build_efi

ROOT = Path(__file__).resolve().parent
REVISION = 'b52ca86e094d19b58e2304417787e96b940e39c6'  # SeaBIOS rel-1.17.0


def encode(path):
    with Image.open(path) as source:
        if source.size != (640, 480) or source.convert('RGBA').getextrema()[3] != (255, 255):
            raise ValueError(f'{path} must be an opaque 640x480 image')
        pixels = source.convert('RGB').tobytes('raw', 'BGR')
    result = bytearray()
    repeated = (i >= 1920 and pixels[i:i+3] == pixels[i-1920:i-1917]
                for i in range(0, len(pixels), 3))
    offset = 0
    for copy, group in itertools.groupby(repeated):
        count = sum(1 for _ in group)
        while count:
            n = min(count, 0x7fff)
            result.extend(struct.pack('<H', n | (0x8000 if copy else 0)))
            if not copy:
                result.extend(pixels[offset:offset + n*3])
            offset += n*3
            count -= n
    return struct.pack('<4sI', b'SNK1', len(result)) + result


def compile_menu(work):
    obj = Path(work) / 'menu.o'
    binary = Path(work) / 'menu.bin'
    subprocess.run(['clang', '--target=i386-none-elf', '-march=i386', '-mregparm=3', '-O3',
                    '-fno-pic', '-ffreestanding', '-fno-stack-protector', '-mstack-alignment=4',
                    '-Wall', '-Werror', '-c', ROOT / 'menu.c', '-o', obj], check=True)
    subprocess.run(['ld.lld.exe' if os.name == 'nt' else 'ld.lld', '-m', 'elf_i386', '-T', ROOT / 'menu.ld', '--oformat=binary',
                    '-o', binary, obj], check=True)
    return binary.read_bytes()


def pack(binary):
    rom = binary.read_bytes()
    if len(rom) != 256*1024 or b'Sanaka UI ready' not in rom:
        raise ValueError('Expected the patched 256 KiB Sanaka SeaBIOS build')
    with tempfile.TemporaryDirectory() as work:
        menu = compile_menu(work)
        font = Path(os.environ.get('SANAKA_BIOS_FONT', ROOT / 'SourceHanSansSC-Light.otf'))
        if not font.exists() and 'SANAKA_BIOS_FONT' not in os.environ:
            font = Path(work) / font.name
            urllib.request.urlretrieve('https://raw.githubusercontent.com/adobe-fonts/source-han-sans/release/OTF/SimplifiedChinese/' + font.name, font)
        # artwork checks the pinned font digest before opening it with Pillow.
        atlases = {lang: artwork(font, lang) for lang in ('chn', 'eng')}
        glyphs = info_glyphs(font)
        splashes = {}
        for lang in atlases:
            image = Image.open(ROOT / f'{lang}.png').convert('RGB')
            draw = ImageDraw.Draw(image)
            draw.rectangle((0,418,639,479), fill=image.getpixel((0,0)))
            face = ImageFont.truetype(str(font),16)
            rows = translations(lang)
            for y, key in [(432,'splash.setup'),(457,'splash.select')]:
                draw.text((320,y),rows[key][1],font=face,anchor='mm',fill='white')
            path = Path(work) / f'{lang}.png'
            image.save(path)
            splashes[lang] = encode(path)
    for lang in ('chn', 'eng'):
        art = splashes[lang]
        if len(art) > 65536 or any(rom[:len(art)]):
            raise ValueError('Artwork does not fit in the empty ROM prefix')
        atlas = atlases[lang]
        if len(menu)>65520 or len(atlas)>704*1024:
            raise ValueError('Menu exceeds ROM layout')
        prefix = b'SNM2'.ljust(16,b'\0') + menu
        prefix = prefix.ljust(65536,b'\0') + atlas
        # Grow downwards so the original SeaBIOS, entry point and atlas stay put.
        if len(glyphs)>3*1024*1024:
            raise ValueError('Name glyphs exceed ROM prefix')
        rom_image = glyphs.ljust(3*1024*1024,b'\0') + prefix.ljust(768*1024,b'\0')
        (ROOT / f'bios-sanaka-{lang}.bin').write_bytes(rom_image + art + rom[len(art):])
        build_efi(lang, atlas, art, glyphs)


if __name__ == '__main__':
    if len(sys.argv) == 2:
        pack(Path(sys.argv[1]))  # Precompiled on a separate Linux build host
    else:
        with tempfile.TemporaryDirectory() as work:
            subprocess.run(['git', '-c', 'core.autocrlf=false', 'clone', '--depth=1',
                            '-b', 'rel-1.17.0', 'https://github.com/coreboot/seabios.git', work], check=True)
            if subprocess.check_output(['git', 'rev-parse', 'HEAD'], cwd=work, text=True).strip() != REVISION:
                raise ValueError('Unexpected SeaBIOS revision')
            subprocess.run(['git', 'apply', ROOT / 'seabios.patch'], cwd=work, check=True)
            shutil.copy(ROOT / 'menu.h', Path(work) / 'src')
            subprocess.run(['make', '-j4', 'PYTHON=python3', 'EXTRAVERSION=-Sanaka', 'out/bios.bin'],
                           cwd=work, check=True)
            pack(Path(work) / 'out/bios.bin')
