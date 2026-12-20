// SPDX-License-Identifier: LGPL-3.0-or-later
// SeaBIOS POST calls this 32-bit ROM entry with its temporary framebuffer.
#include "menu.h"
typedef unsigned int u32;
typedef unsigned char u8;
typedef struct sn_menu Menu;
typedef struct { u32 offset; unsigned short w,h; } Sprite;
#ifdef SN_EFI
#define ATLAS ((const Sprite *)sn_atlas)
#else
#define ATLAS ((const Sprite *)(SN_ADDR+65536))
#endif
#define BLUE 0x1985d8u
#define WHITE 0xffffffu
#define PALE 0xd1ecffu
#define NAVY 0x07589cu
#define W 640
#define H 480
#define ICON 46
enum { ENTER=1, EXPAND, PAGE, BOOT, LEAVE, ROLL, RESULTS, PANEL, SELECT, DETAILS };
typedef struct { unsigned short value[8][41]; int renderer; } VMInfo;
typedef struct {
    Menu *m;
    int x,y,hit,focus,mouse,open,previous,row,choice[3],page,dir,selected;
    int action,progress,top,bottom,left,right,brightness;
    int field,old[6],dirty,results,stage,phase,slide;
    int rate[5],score[4],total;
    VMInfo *info;
    int details;
} View;

static int min(int a,int b) { return a<b?a:b; }
static int max(int a,int b) { return a>b?a:b; }
static int ease(int t) {return (t*t*(768-2*t)+32768)>>16;}
static int lerp(int a,int b,int t) {return a+(((b-a)*t)>>8);}
static u32 scale(u32 c,u32 t) {
    return ((((c&0xff00ff)*t)>>8)&0xff00ff) | ((((c&0xff00)*t)>>8)&0xff00);
}
static u32 blend(u32 a,u32 b,int t) {
    return scale(a,256-t)+scale(b,t);
}
static void fill(u32 *p, int n, u32 col) {
    __asm__ volatile("rep stosl" : "+D"(p), "+c"(n) : "a"(col) : "memory");
}
static void box(View *v,int x,int y,int w,int h,int radius,u32 color) {
    x+=v->slide;
    int a=max(y,v->top), b=min(y+h,v->bottom);
    if (a>=b) return;
    color=scale(color,v->brightness);
    for(int j=a;j<b;j++) {
        int t=max(0,radius-min(j-y,y+h-1-j)-1), inset=0;
        while ((radius-inset)*(radius-inset)+t*t>radius*radius) inset++;
        int l=max(v->left,x+inset),r=min(v->right,x+w-inset);
        if (l<r) fill(v->m->back+j*W+l,r-l,color);
    }
}
static void stamp(View *v,int id,int x,int y,int w,int h,u32 color) {
    x+=v->slide;
    const Sprite *s=ATLAS+id;
    const u8 *mask=(const u8*)ATLAS+s->offset;
    int l=max(v->left,x), r=min(v->right,x+w);
    if(l>=r || h<=0) return;
    int dx=(s->w<<16)/w, dy=(s->h<<16)/h;
    color=scale(color,v->brightness);
    for(int j=max(y,v->top);j<min(y+h,v->bottom);j++) {
        int row=(((j-y)*dy)>>16)*s->w;
        u32 *p=v->m->back+j*W;
        for(int i=l,k=(l-x)*dx;i<r;i++,k+=dx) {
            int a=mask[row+(k>>16)];
            if(a) p[i]=a==255 ? color : blend(p[i],color,a);
        }
    }
}
static int width(int id) {return ATLAS[id].w;}
static void text(View *v,int id,int cx,int cy,u32 c) {
    int w=width(id),h=ATLAS[id].h;
    stamp(v,id,cx-w/2,cy-h/2,w,h,c);
}
static void icon(View *v,int id,int cx,int cy,int size,u32 c) {
    stamp(v,ICON+id,cx-size/2,cy-size/2,size,size,c);
}
static int number(View *v,int n,int x,int y,u32 color) {
    if(n>=10) x=number(v,n/10,x,y,color);
    text(v,35+n%10,x,y,color);return x+9;
}
static int inside(View *v,int id,int x,int y,int w,int h) {
    int hot=v->x>=x && v->x<x+w && v->y>=y && v->y<y+h;
    if(hot) v->hit=id;
    return v->mouse ? hot : v->focus==id;
}
static void header(View *v,int setup,int dy) {
    const u32 *logo=(const u32*)((const u8*)ATLAS+ATLAS[ICON+13].offset);
    for(int j=0;j<34;j++) for(int i=0;i<34;i++)
        v->m->back[(22+dy+j)*W+34+i]=scale(logo[j*34+i],v->brightness);
    text(v,26,79+width(26)/2,39,WHITE);
    box(v,550,24,55,30,15,0x2d93df);text(v,setup?27:28,577,39,WHITE);
    box(v,34,69,571,1,0,0x53a6e6);
    if(!setup)text(v,1,320,133+dy,WHITE);
}
static void startup(View *v,int dy,int misc) {
    int title=misc?131:0;
    text(v,title,52+width(title)/2,108+dy,WHITE);
    int p=v->action==EXPAND?v->progress:256;
    int y=145+dy;
    for(int r=misc?1:0;r<(misc?3:1);r++) {
        int hot=inside(v,r,50,y,540,54);
        int show=(r==v->open?p:0)+(r==v->previous?256-p:0);
        int h=show*62/256,active=r==v->open;
        box(v,50,y,540,54+h,15,blend(hot?0x42a0e6:0x3093de,0x0d72c3,show));
        icon(v,r?r+5:0,83,y+27,29,WHITE);
        text(v,2+r,112+width(2+r)/2,y+27,WHITE);
        int label=(r==0?5:r==1?11:14)+v->choice[r];
        text(v,label,522-width(label)/2,y+27,PALE);
        if(active)icon(v,11,557,y+27,19,WHITE);
        else icon(v,8,557,y+27,20,WHITE);
        if(h>0) {
            v->bottom=y+54+h;
            int n=r?3:4;
            for(int i=0;i<n;i++) {
                int size=512/n, x=64+size*i,cy=y+76+(62-h)/4;
                int sel=v->choice[r]==i;
                hot=inside(v,10+i,x,cy-19,size-6,39);
                box(v,x,cy-19,size-6,39,12,sel?WHITE:hot?0x4da0e1:0x2485d0);
                if(!r && i)icon(v,i,x+22,cy,21,sel?NAVY:WHITE);
                text(v,(r==0?5:r==1?11:14)+i,x+size/2-3+(!r && i?9:0),cy,sel?NAVY:WHITE);
            }
            v->bottom=H;
        }
        y+=63+h;
    }
    if(!misc) {
        int hot=inside(v,1,50,y,540,54);
        box(v,50,y,540,54,15,hot?0x42a0e6:0x3093de);
        stamp(v,161,68,y+12,30,30,WHITE);
        text(v,145,112+width(145)/2,y+27,WHITE);
        icon(v,10,557,y+27,21,WHITE);
    }
}
#include "tools.h"
#include "info.h"
static void settings_page(View *v,int page,int dy){
    if(page==1)tools(v,dy);else startup(v,dy,page==2);
}
static void settings_body(View *v,int dy) {
    int p=v->action==PAGE?v->progress:256;
    int offset=v->slide;
    v->left=max(0,46+offset);v->right=594+offset;
    if(v->action==PAGE) {
        v->slide=-v->dir*560*p/256;
        settings_page(v,v->page-v->dir,dy);
    }
    v->slide=offset+v->dir*560*(256-p)/256;
    settings_page(v,v->page,dy);
    v->slide=offset;v->left=0;v->right=W;
    for(int i=0;i<2;i++) {
        int x=i?616:24,enabled=i?v->page<2:v->page>0;
        if(enabled && inside(v,5+i,x-23,210,46,76))box(v,x-20,228,40,40,20,0x359be4);
        icon(v,9+i,x,248,32,enabled?WHITE:0x75b5e7);
    }
    int progress=v->page*256-v->dir*(256-p);
    for(int i=0;i<3;i++)box(v,296+20*i,426,8,8,4,0x76b7ec);
    box(v,292+20*progress/256,426,16,8,4,WHITE);
    int hot=inside(v,4,50,408,95,44);
    box(v,50,408,95,44,22,hot?0x3599e5:0x1076c7);text(v,18,97,430,WHITE);
    hot=inside(v,3,406,408,184,44);
    box(v,406,408,184,44,22,hot?0xc6ebff:WHITE);
    text(v,v->m->linked?17:21,498,430,NAVY);
    text(v,(v->dirty || v->page==1)?95:v->m->linked?24:25,320,466,PALE);
}
static void setup_view(View *v,int dy) {
    header(v,1,dy);
    if(v->results){score_view(v);return;}
    int p=v->action==DETAILS?v->progress:256;
    int shift=W*(v->details?p:256-p)/256;
    if(shift<W){v->slide=-shift;settings_body(v,dy);}
    if(shift>0){v->slide=W-shift;info_view(v);}
    v->slide=0;
}
static int pages(Menu *m) {return max(1,(m->count+4)/5);}
static void card(View *v,int idx,int cx,int cy,int size,int hot) {
    struct sn_device *d=v->m->devices+idx;
    int color=hot?NAVY:WHITE;
    box(v,cx-size/2,cy-size/2,size,size,size/4,hot?WHITE:0x369ae4);
    icon(v,d->type,cx,cy,size*7/10,color);
    if(size>84) return;
    int label=5+d->type;
    text(v,label,cx-8,cy+66,WHITE);
    number(v,d->number,cx+width(label)/2+3,cy+66,WHITE);
    if(d->mib) {
        int n=d->mib>=1024?d->mib/1024:d->mib;
        int x=cx-(n>999?34:n>99?29:n>9?25:20);
        x=number(v,n,x,cy+90,PALE);
        text(v,d->mib>=1024?32:31,x+12,cy+90,PALE);
    }
}
static void device_page(View *v,int page,int dx,int dy) {
    int n=min(5,v->m->count-page*5);
    v->left=66;v->right=574;
    for(int i=0;i<n;i++) {
        int x=320+(2*i-n+1)*50+dx,y=235+dy,idx=page*5+i;
        int hot=inside(v,10+i,x-46,y-46,92,148);
        card(v,idx,x,y,hot?84:78,hot);
    }
    v->left=0;v->right=W;
}
static void boot_view(View *v,int dy) {
    Menu *m=v->m; int n=pages(m);
    int light=v->brightness;
    if(v->action==BOOT)v->brightness=light*(256-ease(min(256,v->progress*3)))/256;
    header(v,0,dy);
    text(v,19,320,171+dy,PALE);
    if(!m->count)text(v,22,320,247,WHITE);
    if(v->action==PAGE) {
        int dx=v->dir*510*v->progress/256;
        device_page(v,v->page-v->dir,-dx,dy);
        device_page(v,v->page,v->dir*510-dx,dy);
    } else device_page(v,v->page,0,dy);
    for(int i=0;i<2;i++) {
        int x=i?605:35,enabled=i?v->page<n-1:v->page>0;
        int hot=enabled && inside(v,i,x-26,207,52,58);
        if(hot)box(v,x-23,212,46,46,23,0x359be4);
        icon(v,9+i,x,235,33,enabled?WHITE:0x72b7eb);
    }
    for(int i=0;i<n;i++) {
        int w=i==v->page?14:6;
        box(v,320+(2*i-n+1)*10-w/2,370,w,6,3,i==v->page?WHITE:0x7ec0ef);
    }
    int hot=inside(v,2,34,409,118,46);
    box(v,34,409,118,46,23,hot?0x3599e5:0x1076c7);
    text(v,29,61,432,PALE);text(v,23,108,432,WHITE);
    if(m->count)text(v,20,320,432,PALE);
    if(v->action==BOOT) {
        int i=v->selected%5, start=320+(2*i-min(5,m->count-v->page*5)+1)*50;
        v->brightness=light;
        card(v,v->selected,lerp(start,320,v->progress),235,86+v->progress*80/256,1);
    }
}
static void paint(View *v) {
    int p=v->progress,dy=0;
    v->brightness=256;v->hit=-1;
    if(v->action==ENTER){v->brightness=p;dy=(256-p)*18/256;}
    if(v->action==PANEL){v->brightness=176+p*80/256;dy=(256-p)*16/256;}
    if(v->action==BOOT)v->brightness=256-ease(max(0,p-96)*256/160);
    if(v->action==LEAVE)v->brightness=256-p;
    int background=v->action==BOOT?v->brightness*(256-ease(min(256,p*3)))/256:v->brightness;
    fill(v->m->back,W*H,scale(BLUE,background));
    if(v->m->setup)setup_view(v,dy);else boot_view(v,dy);
    if(v->action!=BOOT && v->action!=LEAVE && v->mouse) {
        stamp(v,ICON+12,v->x,v->y,22,22,0x133c64);
        stamp(v,ICON+12,v->x+1,v->y+1,18,18,WHITE);
    }
}
static void render(View *v) {
    paint(v);
    v->m->frame(v->m->fb,v->m->back,W*H*4);
}
static void animate(View *v,int action) {
    Menu *m=v->m;
    int duration=action==BOOT?510:action==LEAVE?260:action==PAGE?350:action==ROLL?190:action==RESULTS?620:action==SELECT?145:300;
    duration=duration*(5-v->choice[2])/4;
    u32 start=m->now(0), ticks=(m->now(duration)-start)/duration;
    if(!ticks)ticks=1;
    int frames=0,ms=0;
    v->action=action;
    for(;;) {
        v->progress=ease(min(256,(ms+8)*256/duration));
        render(v);frames++;
        if(v->progress==256)break;
        int next=frames*1000/60;
        do {
            ms=(m->now(0)-start)/ticks;
        } while(ms<next);
    }
    m->trace(action,frames,(m->now(0)-start)/ticks);
    v->action=0;v->previous=-1;
}
static void send_byte(u8 b) {
    __asm__ volatile("outb %0,%w1" : : "a"(b),"d"(SN_PORT));
}
#include "bench.h"
__attribute__((section(".start"))) int menu(Menu *m) {
    VMInfo info;
    View s={.m=m,.info=&info,.x=320,.y=350,.mouse=1,.focus=m->setup?0:10,.open=-1,.previous=-1,
        .bottom=H,.right=W,.choice={m->order,m->hold==2?0:m->hold==8?2:1,min(2,max(0,m->speed))}};
    View *v=&s;
    if(m->setup)read_info(&info);
    if(m->linked)send_byte(m->setup?'#':'%');
    if(m->clock[0]<1970 || m->clock[0]>9999 || !m->clock[1]) {
        m->clock[0]=2000;m->clock[1]=m->clock[2]=1;
    }
    animate(v,ENTER);
    u32 active_until=m->now(0);
    u32 interval=(m->now(100)-active_until)/12;
    for(;;) {
        int x,y,click,k=m->input(&x,&y,&click), hit=-1;
        if(x!=v->x || y!=v->y || click) {
            active_until=m->now(160);
            v->x=x;v->y=y;v->mouse=1;render(v);
            if(click)hit=v->hit;
        } else if(k<0 && (int)(m->now(0)-active_until)>=0) {
            m->wait();continue;
        }
        // USB tablet reports do not wake the BIOS on every motion. Poll at
        // 120 Hz for a short burst, then return to the idle interrupt wait.
        if(!click && k<0) {
            u32 next=m->now(0)+interval;
            while((int)(m->now(0)-next)<0)__asm__ volatile("pause");
            continue;
        }
        if(k>=0) v->mouse=0;
        if(k==1) {
            if(m->setup && v->open>=0)hit=v->open;
            else hit=m->setup?4:2;
        }
        if(k==0x1c || k==0x39)hit=v->focus;
        if(m->setup) {
            if(v->details && k!=0x44) {
                if(k==1 || k==0x4b || hit==31) {
                    v->details=0;v->focus=v->row=1;animate(v,DETAILS);
                }
                continue;
            }
            if(v->results) {
                if(k==1 || hit==31){v->results=0;v->focus=v->row=1;animate(v,PANEL);}
                else if(hit==30 || k==0x1c)benchmark(v);
                continue;
            }
            if(k==0x49 || k==0x51 || ((k==0x4b || k==0x4d) && v->open<0))
                hit=(k==0x49 || k==0x4b)?5:6;
            if(hit==5 || hit==6) {
                int dir=hit==5?-1:1;
                if(v->page+dir>=0 && v->page+dir<=2) {
                    v->page+=dir;v->dir=dir;v->open=v->previous=-1;
                    v->focus=v->row=v->page==2?1:0;animate(v,PAGE);
                }
                continue;
            }
            if(v->page==1 && v->open==0) {
                if(k==0x4b || k==0x4d || k==15) {
                    v->field=(v->field+(k==0x4b?5:1))%6;animate(v,SELECT);continue;
                }
                if(k==0x48 || k==0x50)hit=10+v->field*2+(k==0x50);
                if(hit>=10 && hit<22){adjust(v,hit);animate(v,ROLL);continue;}
            }
            if(v->page==1 && (hit==30 || (hit==1 && v->open==1 && k==0x1c))) {
                benchmark(v);continue;
            }
            if(k==0x44)hit=3;
            if(k==0x48 || k==0x50 || k==15) {
                do {v->row=(v->row+(k==0x48?4:1))%5;}
                while(v->row<3 && (v->page!=2?v->row==2:v->row==0));
                v->focus=v->row;
            }
            if(v->page!=1 && (k==0x4b || k==0x4d) && v->open>=0) {
                int n=v->open?3:4;
                hit=10+(v->choice[v->open]+(k==0x4b?n-1:1))%n;
            }
            if(v->page==0 && hit==1) {
                if(v->open>=0){v->previous=v->open;v->open=-1;animate(v,EXPAND);}
                v->details=1;v->focus=31;animate(v,DETAILS);
            } else if(hit>=0 && hit<3) {
                v->previous=v->open;v->open=v->open==hit?-1:hit;v->focus=v->row=hit;
                animate(v,EXPAND);
            } else if(v->page!=1 && hit>=10 && hit<10+(v->open?3:4) && v->open>=0) {
                v->choice[v->open]=hit-10;
                if(k<0){v->previous=v->open;v->open=-1;animate(v,EXPAND);}
            } else if(hit==3 || hit==4) {
                int selection=-1;
                if(hit==3) {
                    m->apply_clock=v->dirty;
                    if(m->linked)send_byte(64+v->choice[0]*9+v->choice[1]*3+v->choice[2]);
                    int type=v->choice[0]?:2;
                    for(int i=0;i<m->count;i++)if(m->devices[i].type==type){selection=i;break;}
                }
                animate(v,LEAVE);return selection;
            }
        } else {
            int n=min(5,m->count-v->page*5);
            if(k==0x4b || k==0x4d) {
                int next=v->focus+(k==0x4b?-1:1);
                if(next<10 || next>=10+n)hit=k==0x4b?0:1;
                else v->focus=next;
            }
            if(k==0x49 || k==0x51)hit=k==0x49?0:1;
            if(k>=2 && k<=6)hit=k+8;
            if(hit==2){animate(v,LEAVE);return -1;}
            if(hit==0 || hit==1) {
                v->dir=hit?1:-1;
                int page=v->page+v->dir;
                if(page>=0 && page<pages(m)) {
                    v->page=page;v->focus=10;animate(v,PAGE);
                }
            } else if(hit>=10 && hit<10+n) {
                v->selected=v->page*5+hit-10;animate(v,BOOT);return v->selected;
            }
        }
        render(v);
    }
}
