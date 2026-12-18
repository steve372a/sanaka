// SPDX-License-Identifier: LGPL-3.0-or-later
// SVGA II fixed-function triangle lists. The BIOS supplies pretransformed vertices
// using integer math, so no FPU state is required before boot.
typedef struct { int x,y; } Point;
typedef struct { volatile u32 *p; int n; } Mesh;
static u32 ieee(int x){
    if(!x)return 0;
    u32 sign=x<0?0x80000000u:0,n=x<0?-x:x;
    int exp=31-__builtin_clz(n);
    return sign|((exp+127)<<23)|((n<<(23-exp))&0x7fffff);
}
static void vertex(Mesh *mesh,Point p,u32 color){
    volatile u32 *out=mesh->p+mesh->n++*5;
    out[0]=ieee(p.x);out[1]=ieee(p.y);out[2]=0x3f000000;out[3]=0x3f800000;out[4]=0xff000000|color;
}
static void tri(Mesh *m,Point a,Point b,Point c,u32 x,u32 y,u32 z){
    vertex(m,a,x);vertex(m,b,y);vertex(m,c,z);
}
static void quad(Mesh *m,Point a,Point b,Point c,Point d,u32 top,u32 bottom){
    tri(m,a,b,c,top,top,bottom);tri(m,c,d,a,bottom,bottom,top);
}
static void plane(Mesh *m,int x,int y,int w,int h,u32 a,u32 b){
    quad(m,(Point){x,y},(Point){x+w,y},(Point){x+w,y+h},(Point){x,y+h},a,b);
}
static void oval(Mesh *m,int x,int y,int w,int h,u32 center,u32 edge){
    Point p={x,y+h};
    for(int i=1;i<=20;i++){
        int a=i*1024/20;
        Point next={x+w*sine(a)/256,y+h*sine(a+256)/256};
        tri(m,(Point){x-w/4,y-h/4},p,next,center,edge,edge);p=next;
    }
}
static void room(Mesh *m){
    plane(m,0,0,W,H,0x192841,0x596785);
    quad(m,(Point){0,0},(Point){166,119},(Point){166,342},(Point){0,480},0x285e82,0x103956);
    quad(m,(Point){474,119},(Point){640,0},(Point){640,480},(Point){474,342},0x6a496a,0x431c43);
    quad(m,(Point){166,342},(Point){474,342},(Point){640,480},(Point){0,480},0x182034,0x72809a);
    plane(m,166,119,308,223,0x10192c,0x324567);
    plane(m,222,53,196,6,0xc6f8ff,0xfffffe);
    for(int j=0;j<5;j++){int y=343+6*j*j;plane(m,165-(y-342),y,310+2*(y-342),1,0x647799,0x647799);}
}
static void cube(Mesh *m,int t){
    room(m);oval(m,320,375,95,15,0x090f24,0x354564);
    Point p[8];int a=t*13/50,b=t*7/50;
    for(int i=0;i<8;i++){
        int x=i&1?71:-71,y=i&2?71:-71,z=i&4?71:-71;
        int u=(x*sine(a+256)-z*sine(a))/256,w=(z*sine(a+256)+x*sine(a))/256;
        int h=(y*sine(b+256)-w*sine(b))/256,d=520+(w*sine(b+256)+y*sine(b))/256;
        p[i]=(Point){320+u*510/d,232+h*510/d};
    }
    const u8 faces[][4]={{0,1,3,2},{4,6,7,5},{0,4,5,1},{2,3,7,6},{0,2,6,4},{1,5,7,3}};
    const u32 colors[]={0x38cfff,0x9782ff,0xffcf74,0xff5f9b,0x2de0b8,0xb7d8ff};
    for(int i=0;i<6;i++){
        Point u=p[faces[i][0]],v=p[faces[i][1]],w=p[faces[i][2]],z=p[faces[i][3]];
        if((v.x-u.x)*(w.y-u.y)<=(v.y-u.y)*(w.x-u.x))continue;
        quad(m,u,v,w,z,blend(colors[i],WHITE,65),scale(colors[i],155));
    }
}
static Point spin(int cx,int cy,int x,int y,int angle){
    int s=sine(angle),c=sine(angle+256);
    return (Point){cx+(x*c-y*s)/256,cy+(x*s+y*c)/256};
}
static void glass(Mesh *m,int t){
    // Side-lit green glass. Rotate about the table edge, then release into free fall.
    plane(m,0,0,W,H,0x172534,0x9bafa8);
    plane(m,0,375,W,105,0x4e6669,0x1d313e);
    for(int i=0;i<7;i++)plane(m,45+i*76,0,3,375,0x425364,0x758583);
    plane(m,0,238,332,18,0xeab77e,0x845236);plane(m,0,256,323,15,0x673e2c,0x482622);
    plane(m,213,271,31,151,0x6b4233,0x331f23);
    for(int i=0;i<5;i++)plane(m,0,240+i*3,313+i*3,1,0xbb8056,0xbb8056);
    int time=max(0,t-1100),tip=min(1200,time),drop=min(690,max(0,time-1200));
    int a=tip*tip/12000+drop*175/690,x=315+min(32,time/25)+drop*126/690,y=237+drop*drop/2570;
    oval(m,x,427,90-drop/20,10,0x132d31,0x2c424b);
    if(time<1890){
        const int height[]={0,5,13,106,119,133,138,175,178,186};
        const int radius[]={25,31,32,32,28,15,12,12,15,15};
        const u32 band[]={0x103932,0x24897b,0x79d4bc,0xd0fff2,0x59af98,0x216553,0x277c63,0x153d36,0x529f89,0x17322e};
        for(int j=1;j<10;j++)for(int i=0;i<10;i++){
            int l=i*2-10,r=l+2,u=radius[j-1],v=radius[j];
            u32 col=band[i];
            quad(m,spin(x,y,l*u/10,-height[j-1],a),spin(x,y,r*u/10,-height[j-1],a),
                spin(x,y,r*v/10,-height[j],a),spin(x,y,l*v/10,-height[j],a),scale(col,j==2?120:210),col);
        }
    }else{
        int dt=min(t-2990,2600);
        for(int i=0;i<84;i++){
            unsigned seed=(i+3)*2654435761u;
            int speed=110+(seed%320),elapsed=dt,flight=2*speed,dx=(int)((seed>>13)%421)-250;
            int travel=0;
            for(int j=0;j<5&&elapsed>=flight;j++){
                elapsed-=flight;travel+=dx*flight/1000;dx=dx*6/10;flight=flight*4/10;
            }
            elapsed=min(elapsed,flight);
            int h=elapsed*(flight-elapsed)/1100;
            int xx=503+travel+dx*elapsed/1000+(i%19-9)*8,yy=409+i%33-h;
            int r=3+i%12,angle=(int)(seed&1023)+min(dt,2*speed)*((i%7)-3);
            u32 c=i%3?0x43ad8b:0x8de8cc;
            tri(m,spin(xx,yy,-r,0,angle),spin(xx,yy,r,3,angle),spin(xx,yy,0,h>3?r:3,angle),0x143836,c,0xe1fff8);
        }
    }
}
static void balls(Mesh *m,int t){
    room(m);
    for(int i=0;i<12;i++){
        int z=i/4,r=17+z*5,floor=346+z*44;
        int period=1020+((i*139)%550),phase=(t+period/2+i*137)%period;
        int h=phase*(period-phase)/2300;
        int x=96+148*(i%4)+sine(t/4+i*259)*32/256;
        u32 col=spectrum(i*147);
        oval(m,x,floor,r+6,h/55+3,0x101527,0x354060);
        int squash=max(0,6-h/3),cy=floor-r+squash;
        oval(m,x,cy-h,r+squash,r-squash,blend(col,WHITE,120),scale(col,92));
        oval(m,x-r/3,cy-h-r/3,5,4,WHITE,blend(col,WHITE,116));
    }
}
