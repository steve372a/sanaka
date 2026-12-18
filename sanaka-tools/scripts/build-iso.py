"""Create a Joliet Windows tools disc with pycdlib and verify it before replacing the bundled disc."""
from pathlib import Path
from tempfile import TemporaryDirectory
from io import BytesIO
import pycdlib
import struct

project = Path(__file__).resolve().parents[1]
target = project.parent / 'iso' / 'sanaka-tools.iso'
target.parent.mkdir(exist_ok=True)
files = {
    '/setup.exe': ('SETUP.EXE', (project/'dist/setup.exe').read_bytes()),
    '/autorun.inf': ('AUTORUN.INF', b'[autorun]\r\nopen=setup.exe\r\nlabel=Sanaka Tools\r\n'),
    '/readme.txt': ('README.TXT', (project/'README.md').read_bytes()),
    '/bin/SanakaTools.exe': ('BIN/TOOLS.EXE', (project/'dist/SanakaTools.exe').read_bytes()),
}
for path in ('/setup.exe', '/bin/SanakaTools.exe'):
    pe = files[path][1]
    offset = struct.unpack_from('<I', pe, 60)[0]
    if pe[offset:offset+4] != b'PE\0\0' or struct.unpack_from('<H', pe, offset+4)[0] != 0x14c:
        raise ValueError('Expected an x86 Windows executable: ' + path)
    optional = offset + 24
    if struct.unpack_from('<HH', pe, optional+48) > (5, 0) or any(pe[optional+208:optional+216]) or b'mscoree.dll' in pe.lower():
        raise ValueError('Expected a native Windows 2000 compatible executable: ' + path)
with TemporaryDirectory(dir=target.parent) as temp:
    staged = Path(temp) / target.name
    disc = pycdlib.PyCdlib()
    disc.new(interchange_level=3, joliet=3, vol_ident='SANAKA_TOOLS')
    for name in ('bin',):
        disc.add_directory('/'+name.upper(), joliet_path='/'+name)
    for name,(short,data) in files.items():
        disc.add_fp(BytesIO(data),len(data),iso_path='/'+short+';1',joliet_path=name)
    disc.write(str(staged))
    disc.close()
    disc.open(str(staged))
    for name,(_,data) in files.items():
        check = BytesIO()
        disc.get_file_from_iso_fp(check,joliet_path=name)
        if check.getvalue()!=data:
            raise RuntimeError('Disc verification failed for '+name)
    disc.close()
    staged.replace(target)
print(target, target.stat().st_size)
