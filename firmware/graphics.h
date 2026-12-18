// SPDX-License-Identifier: LGPL-3.0-or-later
// Timings use short unsigned deltas, even when a scene lasts several TSC wraps.
enum { OPEN_TEST, TITLE_TEST, PALETTE, SWEEP, FISH, RETURN_TEST, WAIT_TEST, CUBE, GLASS, BALLS };
typedef struct {int stage,three,elapsed,frames,ms,rate,abort;u32 ticks,last;} Movie;
static void advance(View *v, Movie *a) {
    u32 now=v->m->now(0),dt=(now-a->last)/a->ticks;
    a->last+=dt*a->ticks;a->elapsed+=dt;a->ms+=dt;
}
static int sine(int angle) {
    int t=angle&511,p=t*(512-t);
    return (angle&512?-1:1)*(16*p*256/(5*512*512-4*p));
}
static u32 spectrum(int t){
    const u32 hue[]={0xff2149,0xffab16,0xf5fb1e,0x18eb65,0x00dffa,0x2763ff,0xa638ff,0xff2149};
    int a=t%1792;return blend(hue[a>>8],hue[(a>>8)+1],a&255);
}
static void palette(View *v,int mode,int ms){
    u32 *pixels=v->m->back;
    for(int x=0;x<W;x++)pixels[x]=spectrum(x*1792/W);
    for(int y=H-1;y>=0;y--){
        int k=y<240?y*256/240:256-(y-240)*256/240;
        for(int x=0;x<W;x++){
            u32 c=blend(y<240?WHITE:0,pixels[x],k);
            if(mode==0)c=((x/80+y/60)&1)?WHITE:0;
            if(mode==1)c=scale(((c&0x808080)>>7)*255,y<300?256:144);
            if(mode==2)c&=0xe0e0c0;
            if(mode==3)c=scale(pixels[x],256-y*224/H)&0xf8fcf8;
            if(mode==4)c&=0xf8fcf8;
            pixels[y*W+x]=c;
        }
    }
    box(v,235,408,170,44,22,0x101320);text(v,135+mode,320,430,WHITE);
}
static void fish(View *v,int cx,int light){
    const u32 *logo=(const u32*)((const u8*)ATLAS+ATLAS[144].offset);
    for(int y=0;y<92;y++)for(int i=0;i<92;i++){
        int x=cx+i-46;
        if(x>=0 && x<W)v->m->back[(194+y)*W+x]=blend(BLUE,logo[y*92+i]&WHITE,light);
    }
}
static void fps(View *v,int n,int x,int y,int light){
    int d=digits(n),l=x-(d*15+width(134)+9)/2;
    u32 col=blend(BLUE,WHITE,light);
    int right=draw_num(v,n,110,d,l+7,y,15,col);
    text(v,134,right+9+width(134)/2,y+2,col);
}
static void fade_frame(View *v,int alpha){
    if(alpha>=256)return;
    u32 *p=v->m->back;
    for(int i=0;i<W*H;i++)p[i]=scale(p[i],alpha);
}
static void graphic_frame(View *v,Movie *a,int total){
    int t=a->elapsed,p=ease(min(256,t*256/total));
    int light=ease(min(256,min(t,total-t)*256/340));
    u32 *back=v->m->back;
    switch(a->stage){
    case OPEN_TEST:
        paint(v);
        box(v,320-320*p/256,240-240*p/256,640*p/256,480*p/256,18*(256-p)/256,0);
        break;
    case TITLE_TEST:
        fill(back,W*H,0);stamp(v,a->three?63:62,277,139,86,86,WHITE);
        text(v,a->three?133:132,320,258,WHITE);
        for(int i=0;i<12;i++){
            int angle=t*13/10-i*85,r=5-i/4;
            box(v,320+sine(angle)*20/256-r,319-sine(angle+256)*20/256-r,2*r,2*r,r,scale(0x72c8ff,256-i*17));
        }
        fade_frame(v,light);break;
    case PALETTE:
        palette(v,min(5,t/1200),t);fade_frame(v,light);break;
    case SWEEP:{
        fill(back,W*H,0);
        int row=t/1250,phase=t%1250;
        int x=min(1100,phase)*544/1100,y=row*96+max(0,phase-1100)*96/150;
        if(row==4)y=384;
        if(row&1)x=544-x;
        for(int i=0;i<96;i++)for(int j=0;j<96;j++)back[(y+i)*W+x+j]=spectrum((i+j)*14);
        fade_frame(v,light);break;}
    case FISH:{
        fill(back,W*H,BLUE);
        if(t>=500){
            int move=max(0,t-1050),cycle=move%2500;
            int x=move<1250?320+370*((move*256/1250)*(move*256/1250))/65536:
                -50+740*(((cycle+1250)%2500)*256/2500)*(((cycle+1250)%2500)*256/2500)/65536;
            fish(v,x,ease(min(256,(t-500)*256/550)));
            if(move>0)fps(v,a->rate,320,240,ease(min(256,move*256/400)));
        }
        fade_frame(v,light);break;}
    case RETURN_TEST: paint(v);fade_frame(v,p);break;
    default: break;
    }
}
static int scene3d(View*,Movie*,int);
static int play(View *v,Movie *a,int stage,int duration){
    Menu *m=v->m;
    a->stage=stage;a->elapsed=a->frames=a->ms=a->rate=0;a->last=m->now(0);
    int total=0,window=0;
    while(a->elapsed<duration){
        int x,y,click;
        if(m->input(&x,&y,&click)==1){a->abort=1;return -1;}
        int next=a->elapsed+16;
        if(stage>=CUBE){if(!scene3d(v,a,duration)){a->abort=1;return -1;}}
        else if(stage!=WAIT_TEST){graphic_frame(v,a,duration);m->frame(m->fb,m->back,W*H*4);}
        total++;a->frames++;
        do {advance(v,a);if(a->elapsed<next)__asm__ volatile("pause");}while(a->elapsed<next);
        if(a->ms>=400){a->rate=(a->frames*1000+a->ms/2)/a->ms;a->frames=a->ms=0;}
        if(stage==FISH && a->elapsed<=1050)window=total;
    }
    m->trace(40+stage,total,a->elapsed);
    return (total-window)*10000/max(1,a->elapsed-(stage==FISH?1050:0));
}
static int intro(View *v,Movie *a){
    return play(v,a,OPEN_TEST,520)>=0 && play(v,a,TITLE_TEST,1750)>=0;
}
static int graphic_test(View *v,u32 ticks){
    Movie a={.ticks=ticks};int rate=-1;
    if(intro(v,&a) && play(v,&a,PALETTE,7200)>=0 && play(v,&a,SWEEP,6250)>=0)
        rate=play(v,&a,FISH,16050);
    play(v,&a,RETURN_TEST,430);play(v,&a,WAIT_TEST,2000);return rate;
}
