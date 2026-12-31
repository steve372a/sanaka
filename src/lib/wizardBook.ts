// The destination controls stay in React's tree for the whole transition.
// Size the book from their final layout, then grow only the paper past the viewport.
export function captureCover(button: HTMLButtonElement, page: HTMLElement) {
  const previous = page.cloneNode(true) as HTMLElement;
  previous.removeAttribute('id');
  previous.className = 'previous';
  previous.inert = true;
  previous.querySelectorAll('button')[Array.from(page.querySelectorAll('button')).indexOf(button)].style.visibility = 'hidden';
  return { previous, rect: button.getBoundingClientRect(), old: page.getBoundingClientRect() };
}

export function openBook(main: HTMLElement, page: HTMLElement, origin: ReturnType<typeof captureCover>, done: () => void) {
   const {previous, rect, old} = origin;
   const book = page.parentElement!;
   const area = main.getBoundingClientRect(), dest = page.getBoundingClientRect();
   const W=dest.width+48,H=dest.height+16;
   const x=dest.left-area.left-24,y=dest.top-area.top-8;
   const scale=Math.min(.69,.425*area.width/W,.74*area.height/H);
   const openX=(area.width-W)/2+W*scale/2,openY=(area.height-H)/2;
   const startX=rect.left-area.left+(rect.width-W)/2,startY=rect.top-area.top+(rect.height-H)/2;
   const dx=Math.max(0,(area.width-W)/2)+48,dy=Math.max(0,(area.height-H)/2)+48;
   const place=(el: HTMLElement,l: number,t: number,w: number,h: number)=>Object.assign(el.style,{left:l+'px',top:t+'px',width:w+'px',height:h+'px'});
   place(previous,old.left-area.left,old.top-area.top,old.width,old.height);
   main.prepend(previous);
   main.style.overflow='hidden';
   book.className='book';
   place(book,0,0,W,H);
   const paper=book.querySelector('.paper')!,hinge=book.querySelector('.hinge')!,cover=book.querySelector('.cover')!;
   const running: Animation[]=[];
   const play=(target: Element,frames: Keyframe[],timing: KeyframeAnimationOptions)=>{
     const a=target.animate(frames,{fill:'both',...timing});
     running.push(a);
     return a;
   };
   const OPEN=500,ZOOM=820,total=OPEN+ZOOM;
   const form=(x: number, y: number, sx: number, sy=sx)=>`translate3d(${x}px,${y}px,0) scale(${sx},${sy})`;
   const ease='cubic-bezier(.16,.68,.22,1)';
   // Keep both motions on one timeline so the zoom starts on the last frame of the turn.
   play(previous,[{opacity:1},{opacity:0}],{duration:175,easing:'ease-out'});
   play(cover,[{transform:'rotateY(0deg)'},{transform:'rotateY(-180deg)'}],{duration:OPEN,easing:'cubic-bezier(.36,.04,.38,.93)'});
   play(cover.querySelector('.front')!,[{transform:`scale(${W/rect.width},${H/rect.height})`},{transform:`scale(${1/scale})`}],{duration:OPEN,easing:'cubic-bezier(.2,.7,.22,1)'});
   // The margins grow past the viewport while the live page is still approaching 100%.
   play(paper,[{transform:'scale(1)'},{transform:`scale(${1+2*dx/W},${1+2*dy/H})`}],{delay:OPEN,duration:ZOOM,easing:ease});
   play(hinge,[{transform:'translateX(0) scaleY(1)'},{transform:`translateX(${-dx}px) scaleY(${1+2*dy/H})`}],{delay:OPEN,duration:ZOOM,easing:ease});
   const camera=play(book,[
     {transform:form(startX,startY,rect.width/W,rect.height/H),easing:'cubic-bezier(.2,.7,.22,1)'},
     {transform:form(openX,openY,scale),offset:OPEN/total,easing:ease},
     {transform:form(x,y,1)}
   ],{duration:total});
   const reduced = matchMedia('(prefers-reduced-motion: reduce)');
   const finish = () => running.forEach(a => a.finish());
   window.addEventListener('resize',finish,{once:true});
   reduced.addEventListener('change',finish,{once:true});
   camera.onfinish = done;
   return () => {
     window.removeEventListener('resize',finish);
     reduced.removeEventListener('change',finish);
     camera.onfinish=null;
     running.forEach(a => a.cancel());
     previous.remove();
     main.style.overflow='';
     book.className='book-shell';
     book.removeAttribute('style');
   };
}
