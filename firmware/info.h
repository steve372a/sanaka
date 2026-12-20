// SPDX-License-Identifier: LGPL-3.0-or-later
// Read the boot-time snapshot once, before drawing any setup frames.
static u8 info_byte(void) {
    u8 b;
    __asm__ volatile("inb %w1,%0":"=a"(b):"d"(0x511));
    return b;
}
static void info_select(int key) {
    __asm__ volatile("outw %w0,%w1"::"a"(key),"d"(0x510));
}
static u32 info_size(void) {
    u32 n=0;
    for(int i=0;i<4;i++)n=n*256+info_byte();
    return n;
}
static __attribute__((noinline,minsize)) void read_info(VMInfo *info) {
    info->renderer=0; // Also serves as validity flag for all eight fields.
    info_select(0x19);
    u32 count=info_size();
    if(count>4096)return;
    while(count--) {
        u32 size=info_size();
        int key=info_byte()<<8;
        key+=info_byte();info_byte();info_byte();
        static const char name[]="opt/sanaka/info";
        int match=1;
        for(unsigned i=0;i<56;i++) {
            u8 b=info_byte();
            if(i<sizeof(name) && b!=name[i])match=0;
        }
        if(!match)continue;
        if(size<10 || size>1291)return;
        info_select(key);
        if(info_byte()!='1')return;
        int b=info_byte(), id=b=='S'?156:b=='G'?157:b=='V'?158:b=='D'?159:0;
        int field=-1, digits=0, code=0;
        for(u32 i=2;i<size;i++) {
            b=info_byte();
            if(!b && i==size-1)break;
            if(b==':') {
                if((digits&3) || ++field>=8)return;
                digits=0;info->value[field][0]=0;
                continue;
            }
            if(field<0 || digits>=160)return;
            if(b>='0' && b<='9')b-='0';
            else if(b>='a' && b<='f')b-='a'-10;
            else return;
            code=code*16+b;
            if(!(++digits&3)) {
                info->value[field][digits/4-1]=code>=32?code:'?';
                info->value[field][digits/4]=0;
                code=0;
            }
        }
        if(field==7 && !(digits&3))info->renderer=id;
        return;
    }
}
typedef const unsigned short *InfoText;
#ifdef SN_EFI
#define INFO_GLYPHS sn_glyphs
#else
#define INFO_GLYPHS ((const u8 *)(SN_ADDR-3*1024*1024))
#endif
static int info_index(int c) {
    if(c>=0x4e00 && c<0xa000)return c-0x4e00;
    if(c>=0x3000 && c<0x3040)return 0x5200+c-0x3000;
    if(c>=0xff00 && c<0xff60)return 0x5240+c-0xff00;
    return -1;
}
static int info_latin(int c){return 169+(c>=32 && c<127?c:'?')-32;}
static int info_advance(int c){return info_index(c)>=0?16:width(info_latin(c))-2;}
static int info_width(InfoText s) {
    int w=0;
    while(*s)w+=info_advance(*s++);
    return w;
}
static __attribute__((noinline,minsize)) int info_char(View *v,int c,int x,int y) {
    int idx=info_index(c);
    if(idx<0) {
        int id=info_latin(c);
        stamp(v,id,x-1,y-10,width(id),20,WHITE);
        return x+width(id)-2;
    }
    const u8 *mask=INFO_GLYPHS+144*idx;
    u32 color=scale(WHITE,v->brightness);
    for(int j=0;j<18;j++)for(int i=0;i<16;i++) {
        int px=x+v->slide+i;
        if(px<v->left || px>=v->right)continue;
        int a=((mask[j*8+i/2]>>((1-i%2)*4))&15)*17;
        u32 *p=v->m->back+(y-9+j)*W+px;
        if(a)*p=a==255?color:blend(*p,color,a);
    }
    return x+16;
}
// Keep the filename extension visible when two long names share one row.
static __attribute__((noinline,minsize)) int info_text(View *v,InfoText s,int x,int y,int limit) {
    if(info_width(s)>limit) {
        InfoText end=s;
        while(*end)end++;
        int tail=0,dots=3*info_advance('.');
        while(end>s && tail+info_advance(end[-1])<=(limit-dots)/2)tail+=info_advance(*--end);
        int stop=x+limit-tail-dots;
        while(x+info_advance(*s)<=stop)x=info_char(v,*s++,x,y);
        for(int i=0;i<3;i++)x=info_char(v,'.',x,y);
        s=end;
    }
    while(*s)x=info_char(v,*s++,x,y);
    return x;
}
static __attribute__((noinline,minsize)) void info_view(View *v) {
    VMInfo *info=v->info;
    text(v,161,68,105,WHITE);
    text(v,146,95+width(146)/2,105,WHITE);
    box(v,50,134,540,266,15,0x1076c7);
    for(int row=0;row<7;row++) {
        int y=153+row*38, label=147+row, id=264, x=258, room=571-x;
        if(row)box(v,94,y-19,477,1,0,0x368ed4);
        text(v,162+row,75,y,WHITE);
        text(v,label,96+width(label)/2,y,PALE);
        if(row==6) {
#ifdef SN_EFI
            id=155;
#else
            id=154;
#endif
        } else if(info->renderer) {
            if(row==4)id=info->renderer;
            else if(row==1) {
                // The setup menu edits a preferred device, not an entire boot list.
                int pref=v->choice[0]==1?3:v->choice[0]==3?2:1;
                InfoText a=0,b=0;
                for(int i=0;i<=4;i++) {
                    InfoText name=info->value[i?i:pref];
                    if(i==pref || !*name)continue;
                    if(!a)a=name;else {b=name;break;}
                }
                if(a) {
                    if(b)room-=width(160)+20;
                    x=info_text(v,a,x,y,b?room-min(room/2,info_width(b)):room);
                    if(b) {
                        text(v,160,x+10+width(160)/2,y,WHITE);
                        x+=20+width(160);info_text(v,b,x,y,571-x);
                    }
                    continue;
                }
            } else {
                InfoText value=info->value[row==0?0:row==5?7:row+3];
                if(*value){info_text(v,value,x,y,room);continue;}
            }
        }
        text(v,id,x+width(id)/2,y,WHITE);
    }
    int hot=inside(v,31,50,414,118,44);
    box(v,50,414,118,44,22,hot?0x3599e5:0x1076c7);
    text(v,29,77,436,PALE);text(v,23,124,436,WHITE);
}
