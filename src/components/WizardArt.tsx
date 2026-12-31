import { paths as hardware } from './HardwareIcon';
import windows from '../assets/template-icons/windows-10.svg';
import linux from '../assets/template-icons/linux-tux.png';

const paths = {
  auto:'M10 3l2.2 6L18 11l-5.8 2.2L10 19l-2.2-5.8L2 11l5.8-2zM19 2v5m-2.5-2.5h5M19 16v5m-2.5-2.5h5',
  layers:'M3 8l9-5 9 5-9 5zM3 12l9 5 9-5M3 16l9 5 9-5',
  cube:'M12 2l9 5v10l-9 5-9-5V7zM3 7l9 5 9-5M12 12v10',
  plus:'M5 12h14M12 5v14',folder:'M3 7V5h7l2 2h9v12H3zM3 10h18',
  grip:'M8 5h.5m7 0h.5M8 12h.5m7 0h.5M8 19h.5m7 0h.5',up:'M6 15l6-6 6 6',
  ...hardware, ram: hardware.memory, tune: hardware.custom, bolt: hardware.accelerator,
  back:'M15 6l-6 6 6 6',next:'M9 6l6 6-6 6',close:'M6 6l12 12M18 6L6 18',tick:'M4 12l5 5L20 6',down:'M6 9l6 6 6-6',
  iso:'M21 12a9 9 0 11-18 0 9 9 0 0118 0M14 12a2 2 0 11-4 0 2 2 0 014 0M6 12a6 6 0 014-5.7M18 12a6 6 0 01-4 5.7',
  disk:'M3 14l2.4-8A2 2 0 017 5h10a2 2 0 011.7 1L21 14M5 13h14a2 2 0 012 2v2a2 2 0 01-2 2H5a2 2 0 01-2-2v-2a2 2 0 012-2ZM6 16h.1M9 16h.1',
  box:'M3 7l9-4 9 4-9 4-9-4v10l9 4 9-4V7M12 11v10M7.5 5l9 4v4',
  screen:'M4 4h16q2 0 2 2v10H2V6q0-2 2-2M12 16v4m-5 0h10',
  globe:'M21 12a9 9 0 11-18 0 9 9 0 0118 0M3 12h18M12 3q8 9 0 18-8-9 0-18',
  warn:'M11 4q1-2 2 0l9 15q.4 1-1 1H3q-1.4 0-1-1zM12 9v4m0 3v.4',edit:'M4 16L17 3l4 4-13 13H4zM14 6l4 4',
  info:'M21 12a9 9 0 11-18 0 9 9 0 0118 0M12 11v5m0-9v.5'
};
export type SymbolName = keyof typeof paths;
export function Glyph({name, size = 18}: { name: SymbolName; size?: number }) {
  return <svg aria-hidden="true" className="glyph" width={size} height={size} viewBox="0 0 24 24" fill="none"
    stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round"><path d={paths[name]} /></svg>;
}
export function SystemLogo({os}: { os: string }) {
  return os === 'custom' ? <span className="oslogo other"><Glyph name="box" size={48}/></span>
    : <img className="oslogo" alt="" src={os === 'linux' ? linux : windows}/>;
}
export function Processor({hot}: {hot: boolean}) {
  return <div className={hot ? "board heat" : "board"} aria-hidden="true"><Glyph name="cpu" size={54} /><span className="heatSign"><svg width="23" height="29" viewBox="0 0 24 30"><path fill="#ec773f" d="M12 29C1 29-1 17 6 10q0 5 3 6C13 11 11 6 12 1c13 10 15 28 0 28Z"/><path fill="#ffdd8c" d="M12 28q-8-1 0-11 8 10 0 11"/></svg>Hot! Hot!</span></div>;
}
