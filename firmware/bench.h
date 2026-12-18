// SPDX-License-Identifier: LGPL-3.0-or-later
// Rates in tenths. Use short samples because timer_calc() wraps at 32 bits.
static u32 svread(Menu *m,int reg) {
    u32 val;
    __asm__ volatile("outl %0,%w1"::"a"(reg),"d"(m->svga));
    __asm__ volatile("inl %w1,%0":"=a"(val):"d"(m->svga+1));return val;
}
static void svwrite(Menu *m,int reg,u32 val) {
    __asm__ volatile("outl %0,%w1"::"a"(reg),"d"(m->svga));
    __asm__ volatile("outl %0,%w1"::"a"(val),"d"(m->svga+1):"memory");
}
// Submit a complete, fixed-size SVGA II packet, with a bounded drain.
static int submit(Menu *m,const u32 *words,int n) {
    volatile u32 *fifo=(volatile u32*)(__UINTPTR_TYPE__)m->fifo;
    u32 cursor=fifo[2]/4;
    while(n--){fifo[cursor++]=*words++;if(cursor==16384)cursor=4096;}
    fifo[2]=cursor*4;svwrite(m,21,1);
    u32 until=m->now(400);
    while(svread(m,22) || fifo[3]!=cursor*4)
        if((int)(m->now(0)-until)>=0)return 0;
    return 1;
}
// Exercise the guest's 3D command path, including a synchronized readback.
// An unsupported card or an incorrect pixel must never yield a score.
static int svga_test(Menu *m,u32 ticks) {
    if(!m->svga || !m->video || !m->fifo || svread(m,1) || svread(m,20))return -1;
    u32 saved=svread(m,0);
    svwrite(m,0,0x90000002);
    if(svread(m,0)!=0x90000002 || !(svread(m,17)&0x4000) || svread(m,19)<65536 ||
       svread(m,15)<4194304 || svread(m,18)!=m->fifo || svread(m,13)!=m->video) {
        svwrite(m,0,saved);return -1;
    }
    volatile u32 *fifo=(volatile u32*)(__UINTPTR_TYPE__)m->fifo;
    volatile u32 *pixel=(volatile u32*)(__UINTPTR_TYPE__)(m->video+2097152);
    fifo[0]=fifo[2]=fifo[3]=16384;fifo[1]=65536;
    svwrite(m,2,640);svwrite(m,3,480);svwrite(m,7,32);
    svwrite(m,1,1);svwrite(m,20,1);
    // Context, 256x256 XRGB render target, bind COLOR0.
    const u32 create[]={1045,4,1,1040,48,1,64,1,1,0,0,0,0,0,256,256,1,1050,20,1,2,1,0,0};
    const u32 destroy[]={1046,4,1,1041,4,1};
    int ok=submit(m,create,sizeof(create)/4),count=0;
    u32 start=m->now(0),elapsed=0;
    while(ok && elapsed<ticks*420) {
        u32 rgb=count%2?0x19d8b1:0x1985d8;
        const u32 draw[]={1057,36,1,1,0xff000000|rgb,0x3f800000,0,0,0,256,256,
            1044,64,0xfffffffe,2097152,1024,1,0,0,2,0,0,0,256,256,1,0,0,0};
        *pixel=0;
        ok=submit(m,draw,sizeof(draw)/4) && ((*pixel&0xffffff)==rgb) && ((pixel[65535]&0xffffff)==rgb);
        if(!count)start=m->now(0); // exclude first-use shader and context setup
        count++;elapsed=m->now(0)-start;
    }
    submit(m,destroy,sizeof(destroy)/4);
    svwrite(m,20,0);svwrite(m,1,0);svwrite(m,0,saved);
    return ok && count>1?(count-1)*10000/max(1,elapsed/ticks):-1;
}
#include "graphics.h"
#include "scenes.h"
static void copy_screen(volatile u32 *dest,const volatile u32 *src){
    int count=W*H;
    __asm__ volatile("rep movsl":"+D"(dest),"+S"(src),"+c"(count)::"memory");
}
static int scene3d(View *v,Movie *a,int duration){
    Menu *m=v->m;
    int t=a->elapsed;
    Mesh mesh={(volatile u32*)(__UINTPTR_TYPE__)(m->video+1572864),0};
    if(a->stage==CUBE)cube(&mesh,t);
    else if(a->stage==GLASS)glass(&mesh,t);
    else balls(&mesh,t);
    u32 n=mesh.n*20;
    if(!n || n>65536)return 0;
    // Clear, upload XYZRHW and diffuse colors, draw triangles and read COLOR0 back.
    const u32 commands[]={
        1057,36,1,1,0xff011223,0x3f800000,0,0,0,W,H,
        1044,64,0xfffffffe,1572864,n,2,0,0,1,0,0,0,n,1,1,0,0,0,
        1063,112,1,2,1, 3,0,9,0,2,0,20,0,0, 4,0,10,0,2,16,20,0,0,
        1,mesh.n/3,0xffffffff,0,0,0,0,
        1044,64,0xfffffffe,2097152,W*4,1,0,0,2,0,0,0,W,H,1,0,0,0};
    volatile u32 *pixels=(volatile u32*)(__UINTPTR_TYPE__)(m->video+2097152);
    pixels[240*W+320]=0x011223;
    if(!submit(m,commands,sizeof(commands)/4) || (pixels[240*W+320]&WHITE)==0x011223)return 0;
    copy_screen(m->back,pixels);
    fps(v,a->rate,65,29,256);
    fade_frame(v,ease(min(256,min(t,duration-t)*256/420)));
    copy_screen((volatile u32*)(__UINTPTR_TYPE__)m->video,m->back);
    const u32 update[]={1,0,0,W,H};
    return submit(m,update,5);
}
static int test3d(View *v,u32 ticks){
    Menu *m=v->m;
    if(svga_test(m,ticks)<0)return -1;
    Movie a={.ticks=ticks,.three=1};
    if(!intro(v,&a))return -1;
    u32 saved=svread(m,0);
    svwrite(m,0,0x90000002);
    volatile u32 *fifo=(volatile u32*)(__UINTPTR_TYPE__)m->fifo;
    fifo[0]=fifo[2]=fifo[3]=16384;fifo[1]=65536;
    svwrite(m,2,W);svwrite(m,3,H);svwrite(m,7,32);
    svwrite(m,1,1);svwrite(m,20,1);
    const u32 setup[]={1045,4,1,1040,48,1,64,1,1,0,0,0,0,0,W,H,1,
        1050,20,1,2,1,0,0,1040,48,2,16,37,1,0,0,0,0,0,65536,1,1,
        1055,20,1,0,0,W,H,1049,36,1,1,0,9,0,35,1,5,0};
    int ok=submit(m,setup,sizeof(setup)/4),total=0;
    for(int scene=CUBE;ok && scene<=BALLS;scene++){
        int seconds=scene==GLASS?6:10;
        int rate=play(v,&a,scene,seconds*1000);
        if(rate<0)ok=0;else total+=rate*seconds;
    }
    const u32 destroy[]={1046,4,1,1041,4,2,1041,4,1};
    submit(m,destroy,sizeof(destroy)/4);
    svwrite(m,20,0);svwrite(m,1,0);svwrite(m,0,saved);
    play(v,&a,RETURN_TEST,430);
    return ok?total/26:-1;
}
// Host measures a private temporary file. The BIOS cannot choose a path or
// submit disk writes. An F6 ... F7 numeric reply is accepted only in this test.
static int temp_rate(Menu *m,u32 ticks) {
    if(!m->linked || !m->disk)return -1;
    send_byte('?');
    int value=-1,x,y,click;u32 last=m->now(0),ms=0;
    while(ms<3500) {
        int k=m->input(&x,&y,&click);
        if(k==0x40)value=0;
        else if(k==0x41)return value>0?value:-1;
        else if(k>=2 && k<=11 && value>=0 && value<1000000)value=value*10+(k-1)%10;
        else if(k>=0)value=-1;
        u32 now=m->now(0),delta=(now-last)/ticks;
        if(delta){ms+=delta;last+=delta*ticks;}
        else __asm__ volatile("pause");
    }
    return -1;
}
static int measure(View *v,int kind,u32 ticks) {
    Menu *m=v->m;u32 work=0,elapsed=0,seed=0x371f5u;
    if(kind==1 && !m->disk)return -1;
    // Keep menu painting outside the timed work. Accumulate samples in ms.
    for(int batch=0;batch<10;batch++) {
        u32 start=m->now(0);
        do {
            if(kind==0) {
                for(int n=0;n<10000;n++) {
                    seed^=seed<<13;seed^=seed>>17;seed^=seed<<5;
                }
                __asm__ volatile("":"+r"(seed));
                work+=10000;
            } else {
                if(m->read64k(m->disk,(work>>16)%1024,m->back))return -1;
                work+=65536;
            }
        }while(m->now(0)-start<ticks*36 && work<3000000000u);
        elapsed+=m->now(0)-start;
        v->phase=ease((batch+1)*(kind==1?160:256)/10);render(v);
        if(work>=3000000000u || elapsed>ticks*600)break;
    }
    return work/100/max(1,elapsed/ticks);
}
static void benchmark(View *v) {
    Menu *m=v->m;
    v->results=1;v->stage=v->phase=v->total=0;
    animate(v,PANEL);
    u32 start=m->now(0),ticks=max(1,(m->now(100)-start)/100);
    for(int i=0;i<4;i++) {
        v->stage=i;v->phase=0;render(v);
        int n=i==3?test3d(v,ticks):i==2?graphic_test(v,ticks):measure(v,i,ticks);
        v->rate[i+(i>1)]=n;
        // 1 point per million integer iterations/s, 1 per MB/s for disk,
        // 1 per frame/s for graphics and verified SVGA3D scenes.
        int points=n<0?-1:max(1,n/10);
        if(i==1) {
            int w=v->rate[2]=n<0?-1:temp_rate(m,ticks);
            if(w>0)points+=max(1,w/10);
        }
        m->trace(20+i,n,i==1?v->rate[2]:points);
        v->score[i]=points;v->total+=max(0,points);
    }
    v->stage=4;animate(v,RESULTS);
}
