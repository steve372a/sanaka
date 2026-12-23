from pathlib import Path
from tempfile import TemporaryDirectory
import os, hashlib, subprocess, urllib.request, shutil
project = Path(__file__).resolve().parents[1]
def directx_files():
    # Keep Microsoft's installer, CABs and architecture selection intact.
    url = 'https://download.microsoft.com/download/8/4/a/84a35bf1-dafe-4ae8-82af-ad2ae20b6b14/directx_Jun2010_redist.exe'
    archive = Path(os.environ.get('SANAKA_DX_REDIST', project/'dist/directx_Jun2010_redist.exe')).resolve()
    if not archive.exists():
        urllib.request.urlretrieve(url, archive)
    if hashlib.sha256(archive.read_bytes()).hexdigest() != '053f76dcbb28802e23341b6a787e3b0791c0fa5c8d4d011b1044172dbf89c73b':
        raise ValueError('Unexpected Microsoft DirectX June 2010 package')
    with TemporaryDirectory() as dst:
        if os.name == 'nt':
            subprocess.run([archive, '/Q', '/T:'+dst, '/C'], check=True)
        else:
            subprocess.run([shutil.which('cabextract') or 'cabextract', '-d', dst, archive], check=True)
        payload = {p.name:p.read_bytes() for p in Path(dst).iterdir() if p.is_file()}
        for name in ('DXSETUP.exe','dsetup32.dll','DSETUP.dll','dxupdate.cab','Nov2008_d3dx9_40_x86.cab','Nov2008_d3dx9_40_x64.cab'):
            if not payload.get(name): raise ValueError('Missing component '+name)
        if len(payload) != 157: raise ValueError('Incomplete DirectX redistribution')
        target = project/'dist/directx'
        target.mkdir(exist_ok=True)
        if set(p.name for p in target.iterdir()) - set(payload): raise ValueError('Unexpected file in staging directory')
        for name, data in payload.items(): (target/name).write_bytes(data)

directx_files()
