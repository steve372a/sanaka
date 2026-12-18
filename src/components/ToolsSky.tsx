import type { CSSProperties } from 'react';
import logo from '../../assets/icons/fish.png';

const symbols = {
  clipboard: <g stroke="#197974">
    <rect x="-11" y="-13" width="22" height="28" rx="4" fill="#baf1e2" />
    <rect x="-5" y="-16" width="10" height="6" rx="2.5" fill="white" />
    <path className="sky-check" d="m-6 2 4 4 8-9" pathLength="1" />
  </g>,
  folder: <g stroke="#ac5b18">
    <path d="M-14 8v-17q0-3 3-3h7l4 4h10q3 0 3 3V9Z" fill="#ffbc58" />
    <rect className="sky-paper" x="-8" y="-8" width="16" height="16" rx="2" fill="#fff9ef" />
    <path d="M-13 11l-1-12q0-2 2-2h25q2 0 2 2l-2 11q0 2-3 2h-21Z" fill="#ffdf88" />
  </g>,
  drag: <g stroke="#355cbd">
    <rect x="-14" y="-13" width="20" height="20" rx="4" strokeDasharray="3 4" fill="#dfe9ff" />
    <path className="sky-pointer" d="M-5-6 15 3 7 5 12 13 8 15 3 7-2 13Z" fill="#99caff" />
  </g>,
  gpu: <g stroke="#8152a9">
    <path d="M-7-16v32M0-16v32M7-16v32M-16-7h32M-16 0h32M-16 7h32" />
    <rect x="-12" y="-12" width="24" height="24" rx="4" fill="#e9d6ff" />
    <path className="sky-cube" d="m0-7 6 3.5v7L0 7l-6-3.5v-7ZM-6-3.5 0 0l6-3.5M0 0v7" fill="#fffaff" strokeWidth="1.6" />
  </g>
};

export function ToolsSky({ mobile, duration }: { mobile: boolean; duration: number }) {
  const clouds: [keyof typeof symbols, number, number][] = mobile
    ? [['clipboard', 68, 87], ['folder', 180, 52], ['gpu', 292, 87]]
    : [['clipboard', 52, 98], ['folder', 132, 48], ['drag', 228, 48], ['gpu', 308, 98]];
  return <svg className="tools-sky" viewBox="0 0 360 218" aria-hidden="true"
    style={{ '--cycle': `${duration}ms` } as CSSProperties}>
    <defs>
      <linearGradient id="tools-horizon" x1="0" y1="0" x2="0" y2="1">
        <stop stopColor="var(--dawn)" /><stop offset="1" stopColor="var(--dusk)" />
      </linearGradient>
    </defs>
    <rect width="360" height="218" fill="url(#tools-horizon)" />
    <g className="sky-loop">
      <g fill="#fff" opacity=".48">
        <path className="sky-wave" d="M-90 182Q-30 154 30 182T150 182T270 182T390 182T510 182V226H-90Z" />
        <path opacity=".7" d="M0 201Q58 168 125 199T255 196T360 192V218H0Z" />
      </g>
      {[[29,35],[78,160],[274,144],[324,30],[179,105],[300,179],[111,122]].map(([x,y],i) =>
        <g key={x} transform={`translate(${x} ${y}) scale(${i%3 === 0 ? 1 : .65})`}>
          <path className="sky-star" style={{animationDelay:`${-i*.4}s`}} fill={i%2 ? '#fff' : '#fff0aa'} d="M0-10Q1-1 9 0 1 1 0 10-1 1-9 0-1-1 0-10" />
        </g>)}
      {clouds.map(([name,x,y],i) => <g key={name} transform={`translate(${x} ${y}) scale(${mobile ? 1.12 : .96})`}>
        <g className="sky-cloud" style={{animationDelay:`${.32+i*.24}s`}}>
          <path fill="#fffdfb" d="M-25 22a17 17 0 0 1-1-34c5-23 40-25 48-3a19 19 0 1 1 2 37Z" />
          <g fill="none" strokeWidth="2.3" strokeLinecap="round" strokeLinejoin="round" transform="translate(0 -1)">{symbols[name]}</g>
        </g>
      </g>)}
      <ellipse className="sky-shadow" cx="180" cy="198" rx="45" ry="5" fill="#603a91" opacity=".15" />
      <g className="sky-fish">
        <image href={logo} x="124" y="93" width="112" height="112" />
        {[0,1,2].map(i => <circle key={i} className="sky-bubble" style={{animationDelay:`${1.34+i*.39}s`}}
          cx="131" cy="158" r={i===1 ? 6 : 3.5} fill="#ffffff66" stroke="white" strokeWidth="1.6" />)}
      </g>
    </g>
  </svg>;
}
