// SPDX-License-Identifier: LGPL-3.0-or-later
// Sprite indices follow the localized atlas in art.py.
enum { SYSTEM=64, CLOCK, BENCH, TEMP, YEAR, MONTH, DAY, HOUR, MINUTE, SECOND,
       RUN, AGAIN, TOTAL, CPU, DISK, GRAPHICS, THREE, INTEGER, MOPS, READ,
       WRITE_TEMP, MBPS, FRAMEBUF, CLEAR, OPS, NA, IDLE, BUSY, POINTS, BACK,
       SAFE, VOLATILE, TESTING, NO3D, MEASURED };

static int digits(int n) {
    int count=1;
    while(n>=10){n/=10;count++;}
    return count;
}
static int draw_num(View *v,int n,int id,int count,int x,int y,int step,u32 c) {
    for(int i=count-1;i>=0;i--){text(v,id+n%10,x+i*step,y,c);n/=10;}
    return x+count*step;
}
static int month_days(int year,int month) {
    if(month==2)return 28+(!(year%4) && (year%100 || !(year%400)));
    return 30+((month+(month>7))&1);
}
static void adjust(View *v,int hit) {
    int *f=v->m->clock;
    int field=v->field=(hit-10)/2;
    int lo=field==0?1970:field<3?1:0;
    int hi=field==0?9999:field==1?12:field==2?month_days(f[0],f[1]):field==3?23:59;
    for(int i=0;i<6;i++)v->old[i]=f[i];
    v->dir=(hit&1)?-1:1;
    f[field]+=v->dir;
    if(f[field]>hi)f[field]=lo;
    if(f[field]<lo)f[field]=hi;
    f[2]=min(f[2],month_days(f[0],f[1]));
    v->dirty=1;
}
static void date_picker(View *v,int y) {
    int bottom=v->bottom;
    for(int i=0;i<6;i++) {
        int x=105+86*i,cy=y+74,n=i?2:4,selected=i==v->field;
        text(v,YEAR+i,x,y+16,PALE);
        int hover=inside(v,10+i*2,x-38,y+26,76,30);
        int lower=inside(v,11+i*2,x-38,y+93,76,30);
        u32 bg=selected?0x339ae0:0x177ecb;
        if(selected && v->action==SELECT)bg=blend(0x177ecb,bg,v->progress);
        box(v,x-38,y+26,76,97,13,bg);
        if(hover || lower)box(v,x-30,lower?y+94:y+27,60,28,12,0x59b1ee);
        stamp(v,60,x-12,y+29,24,24,WHITE);icon(v,8,x,y+108,24,WHITE);
        int top=v->top;v->top=cy-17;v->bottom=min(bottom,cy+17);
        int p=v->action==ROLL && v->old[i]!=v->m->clock[i]?v->progress:256;
        int start=x-7*(n-1);
        if(p<256)draw_num(v,v->old[i],110,n,start,cy-v->dir*p*34/256,14,blend(WHITE,bg,p));
        draw_num(v,v->m->clock[i],110,n,start,cy+v->dir*(256-p)*34/256,14,blend(bg,WHITE,p));
        v->top=top;v->bottom=bottom;
    }
}
static void tools(View *v,int dy) {
    text(v,SYSTEM,52+width(SYSTEM)/2,108+dy,WHITE);
    int y=145+dy,p=v->action==EXPAND?v->progress:256;
    for(int r=0;r<2;r++) {
        int show=(r==v->open?p:0)+(r==v->previous?256-p:0);
        int h=show*(r?108:136)/256;
        int hot=inside(v,r,50,y,540,54);
        box(v,50,y,540,54+h,15,blend(hot?0x42a0e6:0x3093de,0x0d72c3,show));
        icon(v,6+r,83,y+27,29,WHITE);
        text(v,CLOCK+r,112+width(CLOCK+r)/2,y+27,WHITE);
        if(!r)text(v,TEMP,530-width(TEMP)/2,y+27,PALE);
        stamp(v,show>=128?60:ICON+8,547,y+17,20,20,WHITE);
        if(h) {
            v->bottom=y+54+h;
            if(!r)date_picker(v,y+54);
            else {
                text(v,SAFE,320,y+68,PALE);
                hot=inside(v,30,218,y+94,204,46);
                box(v,218,y+94,204,46,23,hot?0xc6ebff:WHITE);text(v,RUN,320,y+117,NAVY);
            }
            v->bottom=H;
        }
        y+=63+h;
    }
}
static int word(View *v,int id,int x,int y) {
    text(v,id,x+width(id)/2,y,PALE);return x+width(id)+5;
}
static int metric(View *v,int label,int value,int unit,int x,int y) {
    x=word(v,label,x,y);
    if(value<0)return word(v,NA,x,y);
    x=draw_num(v,value/10,100,digits(value/10),x+3,y,7,WHITE);
    box(v,x-2,y+3,2,2,1,WHITE);
    text(v,100+value%10,x+5,y,WHITE);
    return word(v,unit,x+12,y);
}
static int tween_score(int n,int p){return (n/256)*p+(n%256)*p/256;}
static void score_view(View *v) {
    int done=v->stage==4, p=v->action==RESULTS?v->progress:256;
    int yoff=v->action==PANEL?(256-v->progress)*16/256:0;
    if(done) {
        text(v,TOTAL,320,92,PALE);
        int sum=tween_score(v->total,p),n=digits(sum);
        draw_num(v,sum,120,n,320-13*(n-1),130,26,WHITE);
    } else {
        text(v,TESTING,320,106,WHITE);box(v,150,134,340,6,3,0x4ba5e4);
        box(v,150,134,6+334*(v->stage*256+v->phase)/1024,6,3,WHITE);
    }
    for(int r=0;r<4;r++) {
        int y=163+59*r+yoff,finished=v->stage>r;
        box(v,50,y,540,54,15,v->stage==r?0x0d72c3:0x3093de);
        if(r==1)icon(v,2,83,y+27,31,WHITE);
        else stamp(v,r?60+r:61,67,y+11,32,32,WHITE);
        text(v,CPU+r,113+width(CPU+r)/2,y+17,WHITE);
        int yy=y+40;
        if(!finished)word(v,v->stage==r?BUSY:IDLE,113,yy);
        else if(!r)metric(v,INTEGER,v->rate[0],MOPS,113,yy);
        else if(r==1) {
            int x=metric(v,READ,v->rate[1],MBPS,113,yy);
            metric(v,WRITE_TEMP,v->rate[2],MBPS,x+12,yy);
        } else if(r==2)metric(v,142,v->rate[3],134,113,yy);
        else if(v->rate[4]<0)word(v,NO3D,113,yy);
        else metric(v,143,v->rate[4],134,113,yy);
        if(done && v->score[r]>=0) {
            int n=tween_score(v->score[r],p);
            draw_num(v,n,110,digits(n),550-width(POINTS)-14*(digits(n)-1),y+27,14,WHITE);
            text(v,POINTS,569-width(POINTS)/2,y+29,PALE);
        } else if(finished && v->score[r]<0)text(v,NA,526,y+27,PALE);
    }
    if(done) {
        int hot=inside(v,31,50,412,108,42);
        box(v,50,412,108,42,21,hot?0x369ae4:0x1076c7);text(v,BACK,104,433,WHITE);
        hot=inside(v,30,422,412,168,42);
        box(v,422,412,168,42,21,hot?0xc6ebff:WHITE);text(v,AGAIN,506,433,NAVY);
        text(v,MEASURED,291,433,PALE);
    } else text(v,SAFE,320,435,PALE);
}
