/* Linux x86-64 guest regression for translated blocks at virtual aliases. */
typedef unsigned long U;
typedef int (*Func)(void);
static long sc(U n, U a, U b, U c, U d, U e) {
    register U r10 __asm__("r10")=d, r8 __asm__("r8")=e, r9 __asm__("r9")=0;
    long result;
    __asm__ volatile("syscall":"=a"(result):"a"(n),"D"(a),"S"(b),"d"(c),
        "r"(r10),"r"(r8),"r"(r9):"rcx","r11","memory");
    return result;
}
#define LOG(x) sc(1,1,(U)x,sizeof(x)-1,0,0)
#define CHECK(x) do { if (!(x)) { LOG("FAIL jump cache\n"); sc(60,1,0,0,0,0); } } while (0)
static U page(void) {
    long fd=sc(319,(U)"jump-test",0,0,0,0);
    CHECK(fd>=0 && sc(77,fd,8192,0,0,0)==0);
    return fd;
}
static U map(U fd,U addr,int prot) {
    long m=sc(9,addr,8192,prot,addr?17:1,fd);
    CHECK(m>0 && (!addr || m==addr));
    return m;
}
static void emit(U at, unsigned v) {
    volatile unsigned char *bytes=(void *)at;
    bytes[0]=0xb8; /* mov eax, immediate; ret */
    for(int i=0;i<4;i++) bytes[1+i]=v>>(8*i);
    bytes[5]=0xc3;
}
__attribute__((force_align_arg_pointer)) void _start(void) {
    U a=page(), b=page(), wa=map(a,0,3), wb=map(b,0,3);
    U x=map(a,0,5), y=map(a,0,5);
    for(int n=0;n<2;n++) {
        U offset=n?4094:64;
        Func f=(Func)(x+offset),g=(Func)(y+offset);
        emit(wb+offset,50000);
        for(int i=0;i<1024;i++) {
            emit(wa+offset, i+1);
            CHECK(f()==i+1 && g()==i+1);
            map(b,x,5);
            CHECK(f()==50000 && g()==i+1);
            map(a,x,5);
            CHECK(f()==i+1);
        }
    }
    LOG("PASS 2048 alias and remap cycles\n");
    sc(60,0,0,0,0,0);
}
