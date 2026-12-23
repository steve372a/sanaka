const path = require('node:path');
const fs = require('node:fs');
const {execFileSync} = require('node:child_process');
const esbuild = require('esbuild');
const root = path.resolve(__dirname, '../../..');
const {WebModeService} = require(path.join(root,'runtime/WebModeService.js'));
const [outdir, portText, mode] = process.argv.slice(2);
const port = Number(portText);
const old = mode === 'tag';
const source = 'src/components/NoVncViewport.tsx';
const viewport = old ? execFileSync('git',['show','v0.0.4(beta):'+source],{cwd:root, encoding:'utf8'}) : fs.readFileSync(path.join(root,source),'utf8');
const build = async () => {
  await esbuild.build({
    stdin:{contents:`import {createRoot} from 'react-dom/client'; import {NoVncViewport} from './NoVncViewport';
      // Like the full shell, subscribe to the event stream before mounting the display.
      window.sanakaWebAPI.onDisplayViewers(${port},count=>document.body.dataset.viewers=count);
      createRoot(document.getElementById('root')).render(<NoVncViewport active websocketPort={${port}} onConnectionStateChange={s=>document.body.dataset.state=s}/>);`,
      loader:'tsx', resolveDir:path.join(root,'src/components')},
    plugins:[{name:'isolated-viewport',setup(build){
      build.onLoad({filter:/NoVncViewport\.tsx$/}, args=>({contents:viewport,loader:'tsx', resolveDir:path.dirname(args.path)}));
      build.onLoad({filter:/[\\/]hooks[\\/]useT\.ts$/},()=>({contents:'export const useT=()=>key=>key;'}));
    }}], jsx:'automatic',format:'esm',bundle:true, outfile:path.join(outdir,'viewer.js')
  });
  fs.writeFileSync(path.join(outdir,'web.html'),`<html><head><meta charset="utf-8"><style>body{margin:0;background:#1c1724}.novnc-viewport,.novnc-viewport>div:first-child{position:absolute;inset:0}</style></head><body><div id="root"></div><script type=module src="viewer.js"></script></body></html>`);
  const service = new WebModeService({host:'127.0.0.1',distDir:outdir,getRuntimeManager:()=>({listRunningMachines:async()=>[{displayBackend:'vnc',displayWebSocketPort:port,status:'running'}]})});
  console.log((await service.start()).localUrl);
  process.stdin.resume();process.stdin.on('end',async()=>{await service.stop();process.exit(0)});
};
build().catch(e=>{console.error(e);process.exit(1)});
