import * as T from 'three';
import {RoundedBoxGeometry} from 'three/addons/geometries/RoundedBoxGeometry.js';
import {RoomEnvironment} from 'three/addons/environments/RoomEnvironment.js';
import {mergeGeometries} from 'three/addons/utils/BufferGeometryUtils.js';
export function mount(el,mobile){
const ctx=el.getContext('webgl2',{antialias:true,alpha:true,powerPreference:'high-performance'});
if(!ctx) throw Error('WebGL 2 unavailable');
const renderer=new T.WebGLRenderer({canvas:el,context:ctx,alpha:true,antialias:true}),scene=new T.Scene(),camera=new T.PerspectiveCamera(19.8,2.4,.02,60);
renderer.setPixelRatio(Math.min(window.devicePixelRatio*1.45,mobile?1.45:2));renderer.setClearColor(0,0);renderer.shadowMap.enabled=true;renderer.shadowMap.type=T.PCFSoftShadowMap;
const PM=new T.PMREMGenerator(renderer),room=new RoomEnvironment();scene.environment=PM.fromScene(room,.031).texture;scene.environmentIntensity=.6;room.dispose();PM.dispose();
renderer.toneMapping=T.NeutralToneMapping;renderer.toneMappingExposure=1.01;
const V=(...v)=>new T.Vector3(...v),Q=()=>new T.Quaternion(),R=(x=0,y=0,z=0)=>Q().setFromEuler(new T.Euler(x,y,z,'YXZ')),clamp=x=>Math.max(0,Math.min(1,x)),mix=(a,b,t)=>a+(b-a)*t,smooth=x=>(x=clamp(x),x*x*(3-2*x)),ease=x=>(x=clamp(x),x*x*x*(10-15*x+6*x*x)),{sin,cos,PI}=Math;
function light(color,intensity,x,y,z){const l=new T.DirectionalLight(color,intensity);l.position.set(x,y,z);scene.add(l);return l}
const key=light(0xfffaf5,1.88,-4,9,5);key.castShadow=true;key.shadow.mapSize.setScalar(mobile?1024:2048);Object.assign(key.shadow.camera,{left:-6,right:6,top:5,bottom:-5,near:1,far:25});key.shadow.normalBias=.003;key.shadow.bias=-.00006;key.shadow.radius=4;
light(0xdde6ff,.57,4,1,4);light(0xd1e1ff,1.65,2,6,-7);
function mat(color,metalness=0,roughness=.5,more={}){return new T.MeshStandardMaterial({color,metalness,roughness,...more})}
const dark=mat(0x161a20,.28,.44),inner=mat(0x06070a,0,.94),steel=mat(0xb8c0c7,.9,.26),satin=mat(0xabb0b8,.72,.41),white=mat(0xe4e4e1,.1,.38),rubber=mat(0x2a3039,.05,.71),gold=mat(0xcda157,.8,.26),led=new T.MeshBasicMaterial({color:0xa5f3d7});
function add(o,p,x=0,y=0,z=0){o.position.set(x,y,z);p.add(o);return o}const group=(p,...a)=>add(new T.Group(),p,...a);
function mesh(p,g,m,...a){const obj=new T.Mesh(g,m);obj.castShadow=obj.receiveShadow=true;return add(obj,p,...a)}
function box(p,m,x,y,z,w,h,d,r=0,n=3){return mesh(p,r?new RoundedBoxGeometry(w,h,d,n,r):new T.BoxGeometry(w,h,d),m,x,y,z)}
function disk(p,m,x,y,z,r,d){let q=mesh(p,new T.CylinderGeometry(r,r,d,48),m,x,y,z);q.rotation.x=PI/2;return q}
function rr(w,h,r,x=0,y=0,hole=false){const a=hole?new T.Path():new T.Shape();const X=w/2-r,Y=h/2-r;a.moveTo(x+X,y+h/2);a.lineTo(x-X,y+h/2);a.absarc(x-X,y+Y,r,PI/2,PI,false);a.absarc(x-X,y-Y,r,PI,1.5*PI,false);a.absarc(x+X,y-Y,r,1.5*PI,2*PI,false);a.absarc(x+X,y+Y,r,0,PI/2,false);a.closePath();return a}
function panel(p,m,x,y,z,w,h,d,r,b=.006,holes=[]){const s=rr(w-2*b,h-2*b,r-b);s.holes=holes.map(([a,u,v,f,g])=>rr(a+2*b,u+2*b,v+b,f,g,true));const geo=new T.ExtrudeGeometry(s,{depth:d-2*b,bevelEnabled:b>0,bevelThickness:b,bevelSize:b,bevelSegments:4,curveSegments:10});return mesh(p,geo,m,x,y,z-d/2+b)}
function texture(w,h,draw){const c=document.createElement('canvas');c.width=w;c.height=h;draw(c.getContext('2d'),w,h);const tex=new T.CanvasTexture(c);tex.colorSpace=T.SRGBColorSpace;tex.anisotropy=Math.min(8,renderer.capabilities.getMaxAnisotropy());return tex}
function batch(parent,geos,m){const geo=mergeGeometries(geos);for(const g of geos)g.dispose();return mesh(parent,geo,m)}
const shad=texture(256,256,c=>{const g=c.createRadialGradient(128,128,0,128,128,128);g.addColorStop(0,'#11182fc7');g.addColorStop(.45,'#16203c69');g.addColorStop(1,'#1b233e00');c.fillStyle=g;c.fillRect(0,0,256,256)});
function shadow(p,x,y,z,w,d,opacity){let m=new T.MeshBasicMaterial({map:shad,transparent:true,opacity,depthWrite:false});let obj=mesh(p,new T.PlaneGeometry(w,d),m,x,y,z);obj.castShadow=obj.receiveShadow=false;obj.rotation.x=-PI/2;return obj}
const FLOOR=-1.03;
const ink=mat(0x222328,.12,.58),baseMat=mat(0x15171c,.18,.53),keyMat=mat(0x31343a,.09,.6),red=mat(0xbf1429,0,.54),silk=mat(0xb1b8bf,.57,.34),signal=mat(0x2c8e72,.13,.49),azure=mat(0x244588,.12,.56);
function decal(p,x,y,z,w,h,map,lit=true){
 const matl=lit?new T.MeshBasicMaterial({map,transparent:true,toneMapped:false}):mat(0xffffff,0,.52,{map,transparent:true,depthWrite:false});
 const o=mesh(p,new T.PlaneGeometry(w,h),matl,x,y,z);o.castShadow=false;return o;
}
function type(p,x,y,z,w,h,str,fg='#ddd',weight=600){return decal(p,x,y,z,w,h,texture(384,96,(c,w,h)=>{c.font=`${weight} 77px Arial,sans-serif`;c.textAlign='center';c.textBaseline='middle';c.fillStyle=fg;c.fillText(str,w/2,h/2,w*.97)}),false)}
function wallpaper(guest){return texture(1024,768,(c,w,h)=>{
 const grad=(a,b,colors)=>{let g=c.createLinearGradient(0,a,0,b);colors.forEach((v,i)=>g.addColorStop(i/(colors.length-1),v));return g};
 c.fillStyle=grad(0,h,guest?['#0c2d76','#1676c3','#15b3de','#0498bb']:['#114c9b','#67b9f2','#c5eeff','#e2fbff']);c.fillRect(0,0,w,h);
 if(!guest){
  for(let [x,y,r] of [[72,151,92],[825,262,77],[490,176,49],[239,323,37],[990,118,45]])for(let k=0;k<200;k++){
   let dx=sin(k*17.69)*r*1.74,px=x+dx,py=y+sin(k*14.17)*r*.24+Math.abs(dx)*.23,rr=(.57+.32*cos(k*1.7))*r;
   c.save();c.translate(px,py);c.scale(1.7,.68);let g=c.createRadialGradient(0,0,.2,0,0,rr);g.addColorStop(0,'#ffffff42');g.addColorStop(1,'#ffffff00');c.fillStyle=g;c.fillRect(-rr,-rr,rr*2,rr*2);c.restore()
  }
  c.fillStyle='#526b85';c.beginPath();c.moveTo(0,520);for(let j=0;j<101;j++)c.lineTo(j*11,478-39*cos(j*.062)+7*cos(j*4.3));c.lineTo(w,710);c.lineTo(0,720);c.fill();
  c.fillStyle=grad(360,770,['#85b940','#8ac443','#366e1b','#1d491c']);c.beginPath();c.moveTo(0,442);c.bezierCurveTo(393,349,631,560,1024,506);c.lineTo(w,h);c.lineTo(0,h);c.fill();
  for(let j=0;j<27000;j++){let x=(j*53.4012)%1024,y=465+94*(x/1024)-51*sin(x/184)+((j*17.83)%330);c.fillStyle=j%2?'#1a461c27':'#eaff9420';c.fillRect(x,y,3,1.4)}
 }else{
  for(let j=0;j<19;j++){c.strokeStyle=`rgba(190,245,255,${.11+.023*j})`;c.lineWidth=1+j*.17;c.beginPath();c.moveTo(-40,694-j*4.4);c.bezierCurveTo(450,824-j*24,680,237+j*15,1150,116+j*8);c.stroke()}
  c.save();c.translate(497,366);c.rotate(-.16);
  for(let j=0;j<4;j++) {let x=j%2*133-129,y=Math.floor(j/2)*125-124; c.fillStyle=['#fc7440','#95d43d','#43c7fb','#ffcb46'][j];c.shadowColor='#ffffff81';c.shadowBlur=18;c.beginPath();c.moveTo(x,y);c.bezierCurveTo(x+42,y-26,x+90,y+21,x+121,y);c.lineTo(x+121,y+110);c.bezierCurveTo(x+66,y+134,x+48,y+78,x,y+110);c.fill()}c.restore()
 }
 c.fillStyle=guest?'#112956b9':'#2253b8';c.fillRect(0,728,w,40);c.fillStyle=guest?'#70aadd':'#499344';c.beginPath();c.roundRect(-6,728,guest?51:110,40,18);c.fill();c.fillStyle='white';c.font='bold italic 23px Arial';c.fillText(guest?'◆':'start',14,755);c.font='19px Tahoma';c.fillText('10:08',947,754);
 for(let j=0;j<3;j++){c.fillStyle=['#dadfe1','#ffda89','#b0dcff'][j];c.fillRect(32,27+j*98,34,31);c.fillStyle='#1572aa';c.fillRect(36,31+j*98,25,20);c.fillStyle='#fdfdfd';c.fillRect(18,67+j*98,61,4)}
})}
const keys=[['Esc','F1','F2','F3','F4','F5','F6','F7','F8','F9','F10','F11','F12','Prt','Scr','Ins','Del'],['~','1','2','3','4','5','6','7','8','9','0','-','=','Back:2','Home'],['Tab:1.5','Q','W','E','R','T','Y','U','I','O','P','[',']','\\:1.5','End'],['Caps:1.75','A','S','D','F','G','H','J','K','L',';','\'','Enter:2.25','PgUp'],['Shift:2.15','Z','X','C','V','B','N','M',',','.','/','Shift:1.85','↑','PgDn'],['Fn','Ctrl','Alt:1.4',' :6.25','Alt:1.35','Ctrl','←','↓','→',' ']];
function keyboard(p){
 const caps=[],W=3.23,H=1.13,blue=[];
 const labels=texture(2048,760,(c,w,h)=>{c.textAlign='center';c.textBaseline='middle';keys.forEach((row,j)=>{
  const arr=row.map(v=>v.split(':')),sum=arr.reduce((a,[s,b])=>a+(+b||1),0);let off=0;
  for(const [key,u] of arr){let wid=(+u||1)/sum,X=off+wid/2,Y=(j+.5)/6;off+=wid;
   const g=new RoundedBoxGeometry(wid*W-.013,H/6-.015,.055,2,.014);g.translate((X-.5)*W,(.5-Y)*H,0);(key==='Enter'?blue:caps).push(g);
   c.font='600 '+(key.length>1?32:46)+'px Arial';c.fillStyle='#f2f3f5';c.fillText(key,X*w,(Y-.011)*h,wid*w*.89)
  }
 })});batch(p,caps,keyMat);batch(p,blue,azure);decal(p,0,0,.028,W,H,labels,false);
 disk(p,inner,-.105,-.171,.028,.082,.025);const knob=mesh(p,new T.SphereGeometry(.076,24,16),red,-.105,-.171,.055);knob.scale.z=.67;
}
function socketA(p){
 panel(p,steel,0,0,-.14,.365,.148,.275,.013,.002,[[.337,.124,.008,0,0]]);
 box(p,inner,0,0,-.281,.355,.152,.018);box(p,ink,0,.032,-.157,.268,.038,.247,.003);
 for(let i=0;i<4;i++)box(p,gold,(i-1.5)*.063,.011,-.155,.023,.004,.20);
}
function computer(sign){
 const node=group(scene),p=group(node,sign*2.91,-.777,.03);p.rotation.y=sign<0?-.45:.55;p.scale.setScalar(.866);
 const w=3.6,d=2.86,top=.328;
 shadow(p,0,-.031,.05,5.86,4.45,.45);shadow(p,0,-.023,.12,4.98,3.93,.57);
 box(p,baseMat,.169,.154,0,w-.345,.277,d-.024,.058);box(p,ink,0,.292,0,w,.074,d,.035);box(p,baseMat,0,.039,0,w-.058,.064,d-.09,.031);
 const side=group(p,-w/2,.16,0);side.rotation.y=-PI/2;
 const slots=[-.958,-.553];panel(side,ink,0,0,-.168,d-.03,.236,.334,.037,.008,slots.map(x=>[.376,.159,.017,x,0]));
 const pair=slots.map(x=>{const q=group(side,x,0,0);socketA(q);return q});const port=pair[1];
 disk(side,steel,-.232,0,0,.091,.008);disk(side,inner,-.232,0,.005,.073,.009);
 for(let j=0;j<4;j++)disk(side,footMat,-.232+.038*cos(j*PI/2),.038*sin(j*PI/2),.011,.011,.006);
 for(let j=0;j<2;j++){let x=.015+j*.216;box(side,satin,x,0,.003,.196,.166,.008,.004);box(side,inner,x,0,.008,.17,.14,.007);for(let k=0;k<6;k++)box(side,gold,x+(k-2.5)*.02,.031,.013,.007,.053,.005)}
 for(let j=0;j<2;j++){disk(side,j?signal:red,.427+j*.175,0,.002,.066,.009);disk(side,inner,.427+j*.175,0,.008,.047,.009);box(side,inner,1.018,j*.089-.045,.003,.53,.063,.021,.008)}
 const edge=group(p,0,.154,d/2-.008);box(edge,inner,.014,0,.009,.511,.08,.019,.009);box(edge,keyMat,0,.018,.02,.38,.037,.017,.006);
 for(let i of [-1,1]){let slits=[];for(let j=0;j<16;j++)slits.push(new T.BoxGeometry(.024,.09,.016).translate(i*(.84+j*.041),-.02,.015));batch(edge,slits,inner)}
 const deck=group(p,0,top,0);deck.rotation.x=-PI/2;
 panel(deck,inner,0,.32,.004,3.311,1.185,.028,.034,.005);keyboard(group(deck,0,.321,.041));
 for(let j=0;j<4;j++)panel(deck,j===0?azure:keyMat,-1.38+j*.239,1.081,.018,j===0?.304:.137,.084,.044,.041,.008);
 for(let j=0;j<6;j++){const x=.403+j*.189;box(deck,keyMat,x,1.065,.033,.166,.126,.048,.01);type(deck,x,1.064,.058,.148,.044,['PrtSc','ScrLk','Pause','Ins','Home','PgUp'][j],'#ebedf1')}
 disk(deck,baseMat,-.342,1.081,.025,.067,.035);disk(deck,keyMat,-.342,1.081,.038,.051,.027);
 for(let i of [-1,1]){let slits=[];for(let j=0;j<16;j++)slits.push(new T.BoxGeometry(.021,.119,.008).translate(i*(.89+j*.044),-1.238,.002));batch(deck,slits,baseMat)}
 panel(deck,baseMat,-.061,-.817,.003,1.098,1.003,.027,.047,.006);panel(deck,keyMat,-.061,-.871,.017,.945,.545,.012,.03,.003);
 for(let i of [-1,1]){let x=-.061+i*.333;box(deck,keyMat,x,-.457,.038,.339,.142,.052,.012);box(deck,red,x,-.39,.064,.323,.021,.008,.003);box(deck,keyMat,-.061+i*.237,-1.224,.027,.46,.125,.028,.009)}
 box(deck,keyMat,-.061,-.457,.033,.255,.142,.045,.008);box(deck,azure,-.061,-.39,.057,.225,.021,.007);
 for(let j=0;j<2;j++){let x=-1.48+.24*j;box(deck,satin,x,-.622,.009,.196,.229,.011,.005);box(deck,j?azure:signal,x,-.614,.018,.159,.131,.009,.004);type(deck,x,-.621,.024,.163,.055,j?'intel':'XP')}
 const badge=group(deck,1.42,-.881,.016);badge.rotation.z=.56;type(badge,0,.006,.007,.432,.122,'ThinkPad','#f4f3f2',700);disk(badge,red,-.115,.04,.009,.012,.004);
 const lid=group(p,0,.325,-1.27);lid.rotation.x=-.245;
 panel(lid,baseMat,0,1.324,0,w,2.699,.139,.051,.022);panel(lid,ink,0,1.324,.056,w-.034,2.656,.058,.041,.011);
 panel(lid,inner,0,1.375,.085,3.263,2.445,.014,.018,.004);decal(lid,0,1.375,.095,3.182,2.386,wallpaper(sign>0));
 for(const s of [-1,1]){box(lid,silk,1.463*s,.021,.077,.309,.114,.113,.019);box(lid,baseMat,1.349*s,2.627,.096,.122,.03,.032,.007)}
 type(lid,-1.16,.097,.092,.407,.071,'ThinkPad','#d6d6d4');type(lid,1.203,.093,.092,.216,.065,'T42');for(let j=0;j<9;j++)disk(lid,j%3===1?led:rubber,(j-4)*.075,.093,.092,.018,.008);
 return {node,p,port,kind:sign<0?'host':'vm'}
}
const footMat=mat(0x7b8188,.3,.48);
function phoneLCD(){return texture(360,480,(c,w,h)=>{
 const grad=c.createLinearGradient(0,0,0,h);grad.addColorStop(0,'#f34840');grad.addColorStop(.57,'#8c1c30');grad.addColorStop(1,'#240f2c');c.fillStyle=grad;c.fillRect(0,0,w,h);
 for(let j=0;j<30;j++){c.beginPath();c.moveTo(-36,295+j*3);c.bezierCurveTo(78,60+j*3,201,495-j*15,390,120+j*4);c.strokeStyle=j%2?'#ff9b5b68':'#ffcbb470';c.lineWidth=2.4;c.stroke()}
 c.fillStyle='#fff';c.font='bold 30px Arial';c.fillText('SANAKA',17,90);c.font='bold 52px Arial';c.fillText('10:08',17,148);
 for(let j=0;j<5;j++){c.fillRect(10+j*9,40-j*6,6,6+j*6);c.fillRect(291+j*10,15,8,19)}c.strokeStyle='#fff';c.lineWidth=3;c.strokeRect(286,11,58,27);
 c.font='bold 98px Arial';c.fillText('♫',205,334);c.fillStyle='#190915a6';c.fillRect(0,420,w,60);c.fillStyle='white';c.font='bold 29px Arial';c.fillText('Go to',12,459);c.fillText('Menu',140,459);c.fillText('Names',257,459)
})}
function miniShape(p,m,z,w,h,d,wall=0){
 const outline=(a,b)=>{let s=new T.Shape(),points=[[-.42,.5],[.42,.5],[.5,.28],[.5,-.08],[.37,-.5],[-.37,-.5],[-.5,-.08],[-.5,.28]];s.moveTo(-.42*a,b*.5);for(const [x,y] of points.slice(1))s.lineTo(x*a,y*b);s.closePath();return s};
 const shp=outline(w,h);if(wall)shp.holes=[outline(w-wall*2,h-wall*2)];return mesh(p,new T.ExtrudeGeometry(shp,{depth:d,bevelEnabled:false}),m,0,0,z)
}
function handset(){
 const node=group(scene),p=group(node,-2.965,.326,.14);p.quaternion.copy(R(-.13,.23,-.25));
 const shell=mat(0xe9e8df,.035,.34),redBody=mat(0xc5152a,.045,.48),redKey=mat(0xb20e24,.05,.59),grey=mat(0x6b6d70,.63,.27);
 const scale=.805;p.scale.setScalar(scale);
 const back=group(p,0,-.516,0),front=group(back,0,1.132,.283);
 panel(back,shell,0,-.086,-.124,1.748,2.922,.47,.309,.126);
 panel(back,silk,0,-.086,.082,1.756,2.936,.145,.313,.045);
 panel(back,ink,0,-.083,.153,1.646,2.867,.059,.26,.019);
 panel(back,shell,0,-.864,.188,1.585,1.284,.081,.206,.023);
 const numbers=['1','2','3','4','5','6','7','8','9','✱','0','#'],letters=['','abc','def','ghi','jkl','mno','pqrs','tuv','wxyz','+','',''];
 for(let k=0;k<12;k++){
  const x=(k%3-1)*.492,y=-.545-Math.floor(k/3)*.249;
  panel(back,silk,x,y,.232,.485,.244,.046,.057,.012);panel(back,shell,x,y,.251,.472,.226,.045,.054,.015);
  const map=texture(212,96,c=>{c.fillStyle='#35383a';c.font='bold 67px Arial';c.fillText(numbers[k],28,72);c.font='bold 38px Arial';c.fillText(letters[k],92,63,105)});decal(back,x,y,.275,.416,.171,map,false)
 }
 const port=group(back,.119,1.523,-.137);port.rotation.x=-PI/2;
 panel(port,shell,-.119,0,-.105,1.505,.425,.211,.199,.039,[[.335,.172,.022,0,0]]);
 miniShape(port,steel,-.18,.329,.167,.18,.018);miniShape(port,inner,-.197,.311,.152,.028);box(port,dark,0,.021,-.113,.189,.038,.126,.009);
 for(let i=-2;i<=2;i++)box(port,gold,i*.029,.001,-.107,.014,.006,.094);
 disk(port,footMat,-.608,0,.002,.093,.012);disk(port,inner,-.608,0,.01,.065,.012);disk(port,steel,-.608,0,.021,.015,.017);
 panel(port,grey,.385,0,.006,.237,.099,.031,.049,.011);panel(port,baseMat,.385,0,.02,.192,.072,.021,.033,.008);
 panel(front,grey,0,0,.03,1.781,3.038,.16,.326,.05);
 panel(front,shell,0,.008,.151,1.8,3.086,.28,.344,.087);
 for(let s of [-1,1]){
  panel(front,redBody,s*.723,.212,.183,.374,2.212,.299,.171,.069);
  const music=['◀◀','▶Ⅱ','▶▶'];
  for(let j=0;j<3;j++){
   const x=s*.791,y=.811-j*.54;
   panel(front,redKey,x,y,.319,.18,.453,.056,.078,.013);
   const mark=group(front,x,y,.35);mark.rotation.z=PI/2;
   type(mark,0,0,0,.341,.16,s<0?music[j]:['+','−','●'][j],'#ffffff',800)
  }
 }
 panel(front,shell,0,.268,.257,1.384,2.465,.193,.154,.042);
 panel(front,grey,0,.306,.357,1.228,1.616,.023,.048,.009);
 panel(front,dark,0,.306,.369,1.195,1.579,.016,.039,.006);
 decal(front,0,.306,.38,1.127,1.503,phoneLCD());
 type(front,0,1.235,.359,.681,.158,'NOKIA','#303841',900);
 panel(front,ink,0,1.4,.353,.481,.051,.016,.025,.005);
 for(let i=-1;i<=1;i++)box(front,steel,i*.114,1.401,.366,.008,.043,.006);
 panel(front,shell,0,-.978,.276,1.634,.916,.123,.227,.052);
 panel(front,grey,0,-.61,.342,1.231,.041,.037,.018,.01);
 for(const s of [-1,1]){
  panel(front,silk,s*.475,-1.003,.343,.426,.553,.048,.137,.012);
  panel(front,shell,s*.493,-.879,.37,.36,.251,.039,.095,.012);
  panel(front,shell,s*.493,-1.142,.37,.36,.241,.039,.096,.012);
  panel(front,grey,s*.492,-.887,.392,.169,.029,.007,.013,.002);
  const tel=texture(192,96,c=>{c.beginPath();c.moveTo(26,71);c.quadraticCurveTo(85,-6,166,71);c.lineWidth=24;c.lineCap='round';c.strokeStyle=s<0?'#139555':'#de3040';c.stroke()});decal(front,s*.489,-1.146,.394,.231,.117,tel,false)
 }
 panel(front,grey,0,-1.017,.372,.626,.636,.097,.184,.029);
 panel(front,silk,0,-1.017,.417,.577,.581,.064,.176,.023);
 panel(front,shell,0,-1.017,.45,.35,.345,.043,.083,.011);
 for(let i=0;i<4;i++)disk(front,grey,.226*sin(i*PI/2),-1.017+.226*cos(i*PI/2),.45,.017,.004);
 const vol=group(front,.907,.599,.162);vol.rotation.y=PI/2;panel(vol,redKey,0,0,0,.094,.789,.036,.044,.013);
 shadow(node,-2.95,-1.453,.149,2.66,1.53,.46);
 return {p,node,port,front,kind:'mobile'}
}
const pc=computer(-1),vm=computer(1),phone=handset();phone.node.visible=false;
const wireMat=mat(0x282a2e,.03,.73),plug=group(scene),usbA=group(plug),mini=group(plug);
function makePlug(p,small){
 const m=mat(0x303237,0,.6),band=mat(0x191a1f,0,.67);
 if(small){const m=group(p);m.rotation.z=PI;miniShape(m,steel,0,.282,.119,.255,.015);miniShape(m,inner,.162,.261,.102,.095)}else{
  const g=group(p,0,.049,.131);g.rotation.x=-PI/2;
  panel(g,steel,0,0,0,.312,.262,.012,.008,.002,[-1,1].map(s=>[.042,.051,.005,s*.074,.036]));
  box(p,steel,0,-.049,.131,.312,.012,.262);for(const s of [-1,1])box(p,steel,s*.15,0,.131,.012,.088,.262);
  box(p,ink,0,-.025,.139,.285,.032,.249);for(let i=-1.5;i<2;i++)box(p,gold,i*.061,-.007,.13,.023,.003,.215)
 }
 panel(p,band,0,0,.265,.386,.177,.05,.028,.007);
 panel(p,m,0,0,.559,.466,.239,.583,.051,.023);
 panel(p,band,0,0,.828,.461,.234,.026,.05,.006);
 panel(p,m,0,0,.854,.429,.216,.041,.049,.012);
 const sleeve=mesh(p,new T.CylinderGeometry(.071,.095,.247,32),rubber,0,0,.99);sleeve.rotation.x=PI/2;
 for(let j=0;j<6;j++){mesh(p,new T.TorusGeometry(.093-.004*j,.006,8,32),band,0,0,.894+j*.037)}
 const map=texture(256,320,c=>{c.strokeStyle=c.fillStyle='#bfc1c4';c.lineWidth=14;c.lineJoin='round';c.lineCap='round';c.beginPath();c.moveTo(128,265);c.lineTo(128,50);c.moveTo(128,213);c.lineTo(65,159);c.lineTo(65,125);c.moveTo(128,176);c.lineTo(190,129);c.lineTo(190,92);c.stroke();c.beginPath();c.moveTo(128,8);c.lineTo(94,68);c.lineTo(162,68);c.fill();c.fillRect(169,62,42,42);for(const [x,y,r] of [[128,259,30],[65,117,21]]){c.beginPath();c.arc(x,y,r,0,PI*2);c.fill()}});
 const mark=decal(p,0,.121,.554,.213,.269,map,false);mark.rotation.x=-PI/2;
}
makePlug(usbA,false);makePlug(mini,true);mini.visible=false;

const weave=texture(128,256,(c,w,h)=>{const d=c.createImageData(w,h);for(let x=0;x<w;x++)for(let y=0;y<h;y++){const n=4*(y*w+x),a=x/128*PI*16,b=y/256*PI*24;d.data[n]=d.data[n+1]=d.data[n+2]=135+62*sin(a+b)*cos(a-b)+42*sin(a/2+b);d.data[n+3]=255}c.putImageData(d,0,0)});weave.wrapS=weave.wrapT=T.RepeatWrapping;weave.repeat.set(14,1);wireMat.bumpMap=weave;wireMat.bumpScale=.024;
const cable=mesh(scene,new T.BufferGeometry(),wireMat);cable.frustumCulled=false;
function wire(t,travel,side){
 const axis=V(0,0,1).applyQuaternion(plug.quaternion),from=plug.position.clone().addScaledVector(axis,1.077*plug.scale.x),tip=from.clone().addScaledVector(axis,.86+travel*.26);
 let k=sin(t*1.48-.72)*.23*(1-travel),c2=V(-1.36+k+travel*side*.9,-1.9,4.99),end=V(.68+sin(t)*.1,-3.2,6.5);
 if(mobile&&chosen===0){const bend=smooth((travel-.35)/.65);c2.lerp(from.clone().addScaledVector(axis,3.25).add(V(1.1,-.2,.2)),bend);end.lerp(from.clone().addScaledVector(axis,4.7).add(V(4,-3,1.3)),bend)}
 const path=new T.CubicBezierCurve3(from,tip,c2,end);cable.geometry.dispose();cable.geometry=new T.TubeGeometry(path,66,.067*plug.scale.x,20,false)
}
let chosen=null,phase='idle',hover=null,last=0,epoch=0,start=0,snap,raf;
const reduced=matchMedia('(prefers-reduced-motion:reduce)');
const actors=()=>[mobile?phone:pc,vm];
function resize(){const w=el.clientWidth,h=el.clientHeight;if(!w||!h)return;renderer.setSize(w,h,false);camera.aspect=w/h;camera.updateProjectionMatrix()}
const observer=new ResizeObserver(resize); observer.observe(el);
function idle(t){const f=reduced.matches?0:1;return {p:V(.1*sin(t*1.78)*f,.27+.095*sin(t*2.48)*f,1.33),q:R(-.105*sin(t*2.1)*f,0,0).multiply(R(1.015,.13+.185*sin(t*1.83)*f,.06*sin(t*1.68)*f))}}
function draw(now){
 let dt=clamp((now-last)/70);last=now;const t=(now-epoch)*.001;
 let tm=phase==='idle'?0:reduced.matches?2.6:(now-start)*.001;
 const turn=ease(tm/.88),travel=ease((tm-.24)/.9),insert=smooth((tm-1.22)/.32),hit=clamp((tm-1.52)/.46),kick=.033*sin(hit*PI*2)*Math.exp(-hit*4.8),zoom=ease((tm-1.595)/1.05),orbit=smooth((tm-1.595)/2.11);
 const selectedActor=actors()[chosen??0],side=chosen===1?1:-1,cell=selectedActor===phone;
 pc.p.rotation.y=-.45+(chosen===0&&!cell?2.11*turn:0);vm.p.rotation.y=.55+(chosen===1?.29*turn:0);
 phone.front.position.y=1.132-1.15*(cell?ease(tm/.52):0);
 phone.p.quaternion.slerpQuaternions(R(-.13,.23,-.25),R(.245,-.22,-1.04),cell?turn:0);
 mini.visible=cell&&tm>.12;usbA.visible=!mini.visible;
 const {port}=selectedActor,orientation=port.getWorldQuaternion(Q()),axis=V(0,0,1).applyQuaternion(orientation);
 if(cell)orientation.multiply(R(0,0,PI));
 for(const [i,actor] of actors().entries()){
  const n=actor.node,up=actor.lift??0;actor.lift=mix(up,(phase==='idle'&&hover===i)?.079:0,Math.min(1,dt*.8));n.position.set(0,actor.lift,0);
  if(actor===selectedActor){n.position.addScaledVector(axis,-kick);n.position.y+=turn*(cell?-.375:.214);n.position.x-=side*turn*(cell?.56:.64)}
  else n.position.x+=(i===0?-1:1)*(zoom*2.9+turn*1.3);
  if(actor.indicator){actor.indicator.emissive.set(0x30f6c0);actor.indicator.emissiveIntensity=actor===selectedActor?2.7*insert:0}
 }
 const center=port.getWorldPosition(V()),pose=phase==='idle'?idle(t):snap;
 const end=center.clone().addScaledVector(axis,mix(.398,cell?-.188:-.202,insert));
 plug.position.lerpVectors(pose.p,end,travel);plug.position.y+=.2*sin(travel*PI);plug.position.z+=.22*sin(travel*PI);
 plug.scale.setScalar(mix(1.14,cell?.805:.866,travel));plug.quaternion.slerpQuaternions(pose.q,orientation,ease((tm-.1)/.91));wire(t,travel,side);
 const k=2.4/camera.aspect,narrow=k>1.3,dist=14.1*k;
 const home=V(0,6.34*k,dist),origin=V(0,narrow?-.29:.085,0);
 const angle=mix(.71,1.12,orbit),near=cell?V(-.75,1.22,1.15-.52*orbit):V(sin(angle),.46,cos(angle));
 const dir=near.applyQuaternion(orientation).normalize();
 const focus=center.clone().addScaledVector(axis,.25);if(cell)focus.y-=.015;
 const at=origin.clone().lerp(focus,zoom),look=home.clone().normalize().lerp(dir,zoom).normalize();
 const length=Math.exp(mix(Math.log(home.length()),Math.log((cell?3.37:3.36)*Math.max(1,k*.82)),zoom))*(1-.037*orbit);
 camera.position.copy(at).addScaledVector(look,length);camera.lookAt(at);renderer.render(scene,camera);
 if(phase==='idle'||tm<3.8)raf=requestAnimationFrame(draw);
}
pc.node.visible=!mobile;phone.node.visible=mobile;
last=epoch=performance.now();resize();draw(epoch);
return {
 hover(i){hover=i},
 select(i){if(phase!=='idle')return;chosen=i;phase='moving';start=performance.now();snap=idle((start-epoch)*.001)},
 dispose(){
  cancelAnimationFrame(raf);observer.disconnect();
  scene.traverse(o=>{o.geometry?.dispose();o.shadow?.dispose();if(o.material){for(const v of Object.values(o.material))if(v?.isTexture)v.dispose();o.material.dispose()}});
  scene.environment.dispose();renderer.dispose();renderer.forceContextLoss();
 }
};
}
