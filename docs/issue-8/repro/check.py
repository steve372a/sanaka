"""Windows. Run with Python 3, Pillow, numpy, Playwright, Node, Git and NASM on PATH."""
from pathlib import Path
from playwright.sync_api import sync_playwright
from PIL import Image
import subprocess as sp, os, time, json, tempfile, socket, io, base64, numpy as np
from contextlib import ExitStack
here=Path(__file__).resolve().parent
repo=here.parents[2]
bundle=Path(os.getenv('SANAKA_BUNDLE',repo.parent/'release/win-unpacked/resources/qemu')).resolve()
exe=bundle/'bin/qemu-system-x86_64.exe'
out=Path(os.getenv('ISSUE8_OUT',here.parent/'results')).resolve()
out.mkdir(exist_ok=True,parents=True)

def freeport():
    with socket.socket() as sock:
        sock.bind(('127.0.0.1',0));return sock.getsockname()[1]

def close(child):
    if child.poll() is None:
        child.terminate();child.wait(5)

def run(mode,pw):
    with ExitStack() as stack:
        tmp=Path(stack.enter_context(tempfile.TemporaryDirectory()))
        sp.run(['nasm','-f','bin',here/'window.asm','-o',tmp/'window.img'],check=True)
        with (tmp/'window.img').open('ab') as f:f.truncate(1474560)
        ports=set()
        while len(ports)<3:ports.add(freeport())
        ws,mp,vnc=sorted(ports)
        q=sp.Popen([exe,'-L',bundle/'share/qemu','-nodefaults','-m','64','-vga','std','-display','none','-boot','a',
            '-drive','if=floppy,format=raw,readonly=on,file=window.img','-vnc',f'127.0.0.1:{vnc-5900},websocket=127.0.0.1:{ws}',
            '-qmp',f'tcp:127.0.0.1:{mp},server=on,wait=off'],cwd=tmp)
        stack.callback(close,q)
        app=sp.Popen(['node',here/'viewer.cjs',tmp,str(ws),mode],stdout=sp.PIPE,stdin=sp.PIPE,text=True)
        stack.callback(close,app)
        url=app.stdout.readline().strip();assert url.startswith('http'),url
        sock=stack.enter_context(socket.create_connection(('127.0.0.1',mp),timeout=5));f=stack.enter_context(sock.makefile('rwb'))
        f.readline()
        def cmd(name,**args):
            f.write((json.dumps({'execute':name,'arguments':args})+'\n').encode());f.flush()
            while True:
                data=json.loads(f.readline());assert 'error' not in data,data
                if 'return' in data:return data['return']
        cmd('qmp_capabilities')
        def move():cmd('human-monitor-command',**{'command-line':'sendkey spc 50'});time.sleep(.34)
        def reference():
            cmd('screendump',filename='ref.ppm');return Image.open(tmp/'ref.ppm').convert('RGB')
        pages=[];requests=[0,0]
        for i in range(2):
            b=pw.chromium.launch(channel='msedge',headless=True);stack.callback(b.close)
            p=b.new_page(viewport={'width':900,'height':580});pages.append(p)
            p.on('pageerror',lambda e:print('error',e));p.set_default_timeout(8000)
            def sent(frame,i=i):
                if isinstance(frame,bytes) and len(frame)==10 and frame[:2]==b'\x03\0':requests[i]+=1
            p.on('websocket',lambda socket,i=i:socket.on('framesent',lambda frame:sent(frame,i)))
            p.goto(url);p.wait_for_function('document.body.dataset.state==="connected"');p.wait_for_timeout(600)
        result={'mode':mode,'browser':b.version,'qemu':cmd('query-version'),'clients':len(cmd('query-vnc')['clients']),'samples':[]}
        assert result['clients']==2
        def sample(label):
            ref=reference();diff=[]
            for n,p in enumerate(pages):
                if p.is_closed():continue
                payload=p.evaluate('document.querySelector("canvas").toDataURL().split(",")[1]')
                im=Image.open(io.BytesIO(base64.b64decode(payload))).convert('RGB');assert im.size==ref.size,(im.size,ref.size)
                diff.append(int(np.any(np.array(im)!=np.array(ref),axis=2).sum()))
                if label in ('miss','recovered','focus','rejoin'):
                    im.save(out/f'{mode}-{label}-{n}.png');ref.save(out/f'{mode}-{label}-qemu.png')
            row=dict(stage=label,diff=diff,fullRequests=requests.copy(),size=ref.size)
            print(mode,row,flush=True);result['samples'].append(row);return diff
        sample('start')
        for k in range(4):move();sample('normal'+str(k))
        # Suppress one move's canvas presentation. Never edit screenshots or guest pixels.
        def drop():
            pages[1].evaluate('''() => {const ctx=document.querySelector('canvas').getContext('2d');window.drops=0;
              const original=ctx.drawImage;ctx.drawImage=function(){window.drops++};window.restore=()=>{ctx.drawImage=original}}''')
            move();result['dropped']=pages[1].evaluate('restore();window.drops');assert result['dropped']>0
            move()
        drop();sample('miss');time.sleep(5.55);sample('recovered')
        move();move();drop();sample('beforeFocus');pages[1].evaluate("window.dispatchEvent(new Event('focus'))");time.sleep(.85);sample('focus')
        pages[1].reload();pages[1].wait_for_function('document.body.dataset.state==="connected"');time.sleep(1);move();sample('rejoin')
        pages[1].close();time.sleep(1);sample('alone');time.sleep(5.5);sample('idle')
        (out/f'{mode}.json').write_text(json.dumps(result,indent=2),encoding='utf8')
        return result

if __name__=='__main__':
    with sync_playwright() as pw:
        for mode in os.environ.get('ISSUE8_MODES','tag fixed').split():
            rows=run(mode,pw)['samples']
            assert rows[5]['diff'][0]==0 and rows[5]['diff'][1]>0
            if mode=='tag':assert rows[6]['diff'][1]>0
            if mode=='fixed':
                assert all(not any(r['diff']) for r in rows if r['stage'] not in ('miss','beforeFocus'))
                assert rows[-1]['fullRequests'][0]==rows[-2]['fullRequests'][0]
