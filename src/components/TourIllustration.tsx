import type { ReactNode } from 'react';
import logo from '../../assets/icons/fish.png';
import type { TourScene } from './WelcomeTour';

const tau = 2 * Math.PI;
const ease = (t: number, from: number, to: number) => {
  const u = Math.min(1, Math.max(0, (t - from) / (to - from)));
  return u * u * (3 - 2 * u);
};
const place = (x: number, y: number, scale = 1) => `translate(${x} ${y}) scale(${scale})`;
const sparkle = 'M0-12Q1-1 11 0Q1 1 0 12Q-1 1-11 0Q-1-1 0-12';
const cursor = 'M0 0L5 34L13 25L21 38L28 34L20 21L32 19Z';

function Landscape({ night = false }: { night?: boolean }) {
  return <g clipPath="url(#tour-landscape)">
    <rect x="-124" y="-77" width="248" height="154" fill={night ? '#342b67' : 'url(#tour-dawn)'} />
    <circle cx="66" cy="-29" r="27" fill={night ? '#f3eaff' : '#ffefb9'} />
    <path d="M-125 11Q-59-47 7 15T130-2V80H-125" fill={night ? '#695db7' : '#a68ada'} />
    <path d="M-126 63Q-59 14-23 33T52 10T128 11V80H-126" fill={night ? '#9582dc' : '#7559ab'} />
    <path d="M-126 39Q-75 13-16 52T128 38V80H-126" fill={night ? '#46377c' : '#57448c'} />
    <rect x="-39" y="52" width="78" height="17" rx="8.5" fill="#ffffff55" />
    {['#ffd6ad','#c2fff2','#f8e4ff','#98dfff'].map((fill,i) => <circle key={i} fill={fill} cx={i*16-24} cy="60.5" r="5" />)}
  </g>;
}

function Monitor({ children, night }: { children?: ReactNode; night?: boolean }) {
  return <g>
    <path d="M-22 78h44l5 24h26q8 0 8 9H-61q0-9 8-9h26Z" fill="#c3b3ed" stroke="#4c3a78" strokeWidth="4" />
    <rect x="-134" y="-87" width="268" height="176" rx="20" fill="#3b2e62" stroke="#4c3a78" strokeWidth="3" />
    <Landscape night={night} />{children}
  </g>;
}

function Phone({ children }: { children?: ReactNode }) {
  return <g>
    <rect x="-55" y="-101" width="110" height="202" rx="22" fill="#403267" stroke="#fbf5ff" strokeWidth="4" />
    <rect x="-46" y="-92" width="92" height="184" rx="16" fill="url(#tour-mint)" />
    <rect x="-15" y="-86" width="30" height="7" rx="3.5" fill="#403267" />
    <path d="M-14 83H14" stroke="#4a4979" strokeWidth="4" />{children}
  </g>;
}

function Fish({ x=0, y=0, size=116 }: { x?: number; y?: number; size?: number }) {
  return <image href={logo} x={x-size/2} y={y-size/2} width={size} height={size} />;
}

function Folder({ mint }: { mint: boolean }) {
  return <g strokeWidth="4" stroke={mint ? '#286869' : '#875224'}>
    <path d="M-82 47V-46q0-12 12-12h43l17 16H70q12 0 12 12v77Z" fill={mint ? '#4eb8b2' : '#ed9956'} />
    <rect x="-66" y="-30" width="132" height="67" rx="7" fill="#fffefa" stroke="none" />
    <path d="M-82 45l-5-51q-1-11 12-11H75q13 0 12 11l-5 51q-1 12-13 12H-69q-12 0-13-12Z" fill={mint ? '#8ce7d7' : '#ffce78'} />
    <path d="M-62-3h52" stroke="#ffffff99" strokeWidth="5" />
  </g>;
}

function Paper() {
  return <g stroke="#60468b" strokeWidth="3.5">
    <path d="M-28 30V-30q0-6 6-6H9l19 19v47q0 6-6 6h-44q-6 0-6-6Z" fill="#fffaff" />
    <path d="M9-36v19h19M-14-5h27M-14 7h27M-14 19h14" fill="none" />
  </g>;
}

// Project a rotating cube onto the guest desktop. Sort side faces by depth.
function Cube({ phase }: { phase: number }) {
  const corners = Array.from({ length: 4 }, (_, i) => {
    const a = phase * tau * .48 + i * Math.PI/2 + .36;
    return { x: 72 * Math.cos(a), z: 72 * Math.sin(a) };
  });
  const point = (i: number, y: number) => `${corners[i%4].x},${corners[i%4].z * .42 + y}`;
  const sides = corners.map(({z},i) => ({ i, depth: z + corners[(i+1)%4].z }));
  return <g stroke="#fffbff" strokeWidth="2.5">
    {sides.sort((a,b) => a.depth-b.depth).map(({i}) => <polygon key={i}
      fill={['#8a63ef','#fc96bb','#643eb6','#53beb9'][i]}
      points={[point(i,-43),point(i+1,-43),point(i+1,43),point(i,43)].join(' ')} />)}
    <polygon points={corners.map((_,i) => point(i,-43)).join(' ')} fill="#ffe2aa" />
  </g>;
}

function Scene({ scene, t, android }: { scene: TourScene; t: number; android: boolean }) {
  const bob = Math.sin(t*tau) * 5;
  switch (scene) {
    case 'devices':
      return <>
        <g transform={place(269 + 40*(1-ease(t,0,.36)),119)}><Monitor><Fish y={-13+bob} size={145} /></Monitor></g>
        <g transform={place(419,151+56*(1-ease(t,.1,.4)),.9)} opacity={ease(t,.1,.36)}>
          <Phone><Fish y={-3-bob} size={86}/></Phone>
        </g>
        {[0,1,2].map(i => <circle key={i} cx={166-i*12} cy={95-i*21+bob} r={4+i*2} stroke="white" strokeWidth="2.5" fill="#ffffff55" />)}
      </>;
    case 'cpu':
      return <>
        {[0,1,2,3].map(i => <g key={i} transform={place(300,86+i*30)}>
          <path d="M-181 0H181" stroke="var(--tour-track)" strokeWidth="6" strokeDasharray="4 12" />
          <path d="M-21 0H8" transform={place(-169+340*((t*2+i*.28)%1),0)} stroke={i%2 ? '#ffad68':'#37bfae'} strokeWidth="9" />
        </g>)}
        <g transform={place(300,131+bob*.5)}>
          {[-52,-26,0,26,52].map(n => <path key={n} d={`M${n}-93v186M-93 ${n}h186`} stroke="#8071ad" strokeWidth="10" />)}
          <rect x="-80" y="-80" width="160" height="160" rx="27" fill="#3e315e" stroke="#fff6ff" strokeWidth="4" />
          <rect x="-63" y="-63" width="126" height="126" rx="16" fill="url(#tour-mint)" />
          <text y="7" fontSize="40" fill="#3e315e">TCG</text>
          {[-18,0,18].map((x,i) => <path key={x} d={`M${x-4} 22l8 8-8 8`} stroke="#574485" fill="none"
            strokeWidth="6" opacity={.62+.38*Math.sin(t*tau*3-i*1.5)} />)}
        </g>
        <g fill="var(--tour-ink)" fontSize="21"><text x="111" y="57">ARM</text><text x="492" y="57">x86</text></g>
      </>;
    case 'gpu':
      return <>
        <g transform={place(300,130)}><Monitor night>
          <rect x="-103" y="-59" width="206" height="107" rx="10" fill="#fff8ff33" stroke="#fff9" strokeWidth="2" />
          <ellipse cx="0" cy="39" rx="63" ry="12" fill="#2d184955" />
        </Monitor></g>
        <g transform={place(300,113+bob,.8+.23*ease(t,.08,.37))}><Cube phase={t} /></g>
        <g transform={place(431,68-bob,.82+.18*ease(t,.2,.38))}>
          <rect x="-54" y="-23" width="108" height="46" rx="23" fill="#adf2de" stroke="#43375e" strokeWidth="3" />
          <text y="8" fontSize="23" fill="#393455">60 Hz</text>
        </g>
      </>;
    case 'share': {
      const sync = ease(t,.15,.44);
      return <>
        <path d="M142 136H458" stroke="var(--tour-track)" strokeDasharray="6 13" strokeWidth="6" />
        {[-1,1].map(n => <g key={n} transform={place(300+161*n,130)}>
          {n===-1 && android ? <g transform="scale(.93)"><Phone/></g> : <g transform="scale(.7)"><Monitor/></g>}
          <g transform={place(0,-5,.46*sync)}><Folder mint /></g>
          <circle cx={-n*(160-100*sync)} cy="6" r={7*(1-sync)} fill="#51c7b7" />
        </g>)}
        <g transform={place(300,86+bob,.87)}><Folder mint /></g>
        <g transform={place(300,176,.95)}>
          <rect x="-31" y="-38" width="62" height="76" rx="9" fill="#fffbff" stroke="#654b94" strokeWidth="4" />
          <rect x="-15" y="-44" width="30" height="13" rx="6" fill="#9565de" />
          <path d="M-15 1l10 11 20-24" pathLength="1" strokeDasharray="1" strokeDashoffset={1-ease(t,.41,.69)} stroke="#26977f" strokeWidth="6" fill="none" />
        </g>
      </>;
    }
    case 'drag': {
      const x = ease(t,.08,.39) - ease(t,.55,.89);
      const lift = 4*x*(1-x);
      return <>
        <path d="M166 130Q300-54 434 130" stroke="var(--tour-track)" strokeWidth="4" strokeDasharray="5 10" fill="none" />
        {[166,434].map((cx,i) => <g key={cx} transform={place(cx,149,.83+(i ? x : 1-x)*.07)}>
          <rect x="-136" y="-88" width="272" height="176" rx="18" stroke="#564778" strokeWidth="4" fill={i ? '#d3f6f0' : '#fef1e7'} />
          <path d="M-135-57h270" stroke="#57477d" strokeWidth="3" />
          {['#fc797a','#ffbd48','#45cbad'].map((color,j) => <circle key={j} cx={j*18-112} cy="-72" r="6" fill={color}/>)}
          <g transform="translate(0 25) scale(.79)"><Folder mint={i===1}/></g>
        </g>)}
        <g transform={`${place(166+x*268,141-lift*90)} rotate(${lift*9})`}>
          <Paper/>
          <path d={cursor} transform="translate(12 9)" stroke="#fff" strokeWidth="3.5" fill="#352855"/>
        </g>
      </>;
    }
    case 'touch':
    case 'screen': {
      const touch = scene === 'touch';
      const zoom = ease(t,.18,.46)-ease(t,.66,.91);
      return <g transform={place(300,126,1.04)}>
        <Monitor>
          <g clipPath="url(#tour-landscape)">
            <g transform={place(0,0,touch ? 1 : 1+zoom*.55)}><Landscape /></g>
          </g>
          <path d={cursor} transform={place(-76+68*ease(t,.02,.36),-26)} stroke="#fff" strokeWidth="3" fill="#352855" />
          {touch && <>
            {[0,1].map(i => <g key={i} transform={place(-46+42*i,12-17*i)}>
              <circle r={16+ease(t,.28,.62)*29} fill="none" stroke="#fff" strokeWidth="3" opacity={1-ease(t,.31,.62)} />
              <circle r={15-6*zoom} fill="#ffffffaa" stroke="#fff" strokeWidth="3" opacity={1-ease(t,.4,.52)} />
            </g>)}
            <g transform={place(17,-28,ease(t,.41,.54))}>
              <rect width="89" height="81" rx="9" fill="#fffaff" />
              <rect x="6" y="8" width="77" height="20" rx="6" fill="#e7d8fb" />
              <path d="M17 18h42M17 40h55M17 61h29" stroke="#78659a" strokeWidth="5" />
            </g>
          </>}
        </Monitor>
      </g>;
    }
    case 'snapshot': {
      const rewind = ease(t,.47,.85);
      return <>
        {[-1,1].map(n => <g key={n} transform={`${place(300+n*(128-36*rewind),130,.68)} rotate(${n*10})`}>
          <rect x="-132" y="-85" width="264" height="170" rx="21" fill="#fff" />
          <Landscape night={n===1}/>
        </g>)}
        <g transform={place(300,125+bob,.91)}>
          <rect x="-134" y="-87" width="268" height="174" rx="23" fill="#fffbff" />
          <Landscape night />
          <g opacity={1-ease(t,.1,.3)+rewind}><Landscape /></g>
        </g>
        <g transform={`translate(300 196) rotate(${-360*rewind})`}>
          <circle r="41" fill="#49376a" stroke="#fff6ff" strokeWidth="4" />
          <path d="M-21-5a22 22 0 1 1 2 16M-22-20v16h15M0-12V1l10 6" fill="none" stroke="#b9ffe7" strokeWidth="5" />
        </g>
      </>;
    }
    case 'remote': {
      const x = -40+80*ease(t,.21,.61);
      return <>
        <g transform={place(213,124,.92)}><Monitor><Fish x={x} y={bob-9} size={115}/></Monitor></g>
        <g transform={place(454,132,.96)}><Phone>
          <g transform="scale(.35)"><Landscape/><Fish x={x} y={bob-9} size={115}/></g>
          <path d={cursor} transform={place(x*.5,14,.68)} fill="#433163" stroke="white" strokeWidth="3" />
        </Phone></g>
        {[0,1,2].map(i => <circle key={i} cx={351+i*16} cy="132" r={5+2*Math.sin(t*tau*3+i)} fill="var(--tour-ink)" />)}
        <g transform={place(374,65)} fill="none" stroke="var(--tour-ink)" strokeWidth="5">
          <path d="M-23 0q23-22 46 0M-13 10q13-12 26 0M0 20h.1" />
        </g>
      </>;
    }
  }
}

export function TourIllustration({ scene, phase, android }: { scene: TourScene; phase: number; android: boolean }) {
  const enter = 1-ease(phase,0,.14), exit = ease(phase,.91,1);
  return <svg viewBox="0 0 600 268" className="welcome-tour__art" aria-hidden="true" strokeLinecap="round" strokeLinejoin="round" textAnchor="middle" fontWeight="700">
    <defs>
      <linearGradient id="tour-dawn" x2=".3" y2="1"><stop stopColor="#87bdfa"/><stop offset="1" stopColor="#ffcaed"/></linearGradient>
      <linearGradient id="tour-mint" x2=".4" y2="1"><stop stopColor="#baf8e5"/><stop offset="1" stopColor="#83c9e7"/></linearGradient>
      <clipPath id="tour-landscape"><rect x="-124" y="-77" width="248" height="154" rx="12" /></clipPath>
    </defs>
    <ellipse cx="300" cy="135" rx="245" ry="101" fill="none" stroke="var(--tour-track)" strokeWidth="2" transform="rotate(-9 300 135)" />
    {[[88,77],[155,221],[474,211],[519,92],[194,26],[385,235]].map(([x,y],i) => <path key={i} d={sparkle}
      transform={`${place(x,y,.77+.32*Math.sin(phase*tau+i*2))} rotate(${phase*90})`} fill={['#ffae6c','#aa85ee','#42bcab'][i%3]} />)}
    <ellipse cx="300" cy="245" rx="160" ry="8" fill="#604597" opacity=".12" />
    <g transform={`translate(${22*(enter-exit)} ${10*enter})`}>
      <Scene scene={scene} t={phase} android={android} />
    </g>
  </svg>;
}
