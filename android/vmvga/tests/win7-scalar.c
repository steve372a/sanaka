/* Same binary on x64 host and VM. Build with MinGW GCC -O2 -nostdlib
 * -Wl,-e,run_checks -lkernel32 -luser32. Pass --serial in the VM only. */
#include <windows.h>
#include <stdint.h>
#include <immintrin.h>

static const unsigned values[] = {
    0,0x80000000,1,0x807fffff,0x00800000,0x23ffffff,0x24000000,
    0x34ffffff,0x3f000000,0x3f800000,0x3f800001,0x40000000,0xc0100000,
    0x4effffff,0x4f000000,0xcf000000,0x5b7fffff,0x5b800000,
    0x7f7fffff,0x7f800000,0xff800000,0x7fc12345,0xff812345
};
typedef struct { uint32_t lane[4]; } Vec;
static uint32_t mix(uint32_t h, uint32_t item) { return (h ^ item)*16777619u; }
static uint32_t hash(uint32_t h, Vec v) {
    for (int i=0;i<4;i++) h=mix(h,v.lane[i]);
    return h;
}

/* Four aligned accesses can stay in one page, cross a 4 KiB boundary or
 * jump to a non-adjacent page. Verify both directions and the untouched tail. */
static uint32_t memory_checks(void) {
    static uint32_t src[4096] __attribute__((aligned(4096)));
    static uint32_t dst[4096] __attribute__((aligned(4096)));
    uint32_t h=19;
    for (unsigned i=0;i<4096;i++) {
        src[i]=i*0x19660du+0x3c6ef35fu;
        dst[i]=0x5555aaaau;
    }
    for (unsigned i=0;i<2032;i+=4) {
        unsigned j=(2032-i);
        __asm__ volatile("movaps (%0),%%xmm6; movaps 16(%0),%%xmm7; "
                         "movaps 32(%0),%%xmm8; movaps 8192(%0),%%xmm9; "
                         "movaps %%xmm6,(%1); movaps %%xmm7,16(%1); "
                         "movaps %%xmm8,32(%1); movaps %%xmm9,8192(%1)"
                         ::"r"(src+i),"r"(dst+j):"xmm6","xmm7","xmm8","xmm9","memory");
        for(unsigned k=0;k<12;k++)h=mix(h,dst[j+k]);
        for(unsigned k=0;k<4;k++)h=mix(h,dst[j+2048+k]);
    }
    for(unsigned k=0;k<4096;k++)h=mix(h,dst[k]);
    return h;
}

void run_checks(void) {
    HANDLE port=INVALID_HANDLE_VALUE;
    const char *cmd=GetCommandLineA();
    while (*cmd && lstrcmpA(cmd,"--serial")) cmd++;
    if (*cmd) {
        port=CreateFileA("COM1",GENERIC_WRITE,0,NULL,OPEN_EXISTING,0,NULL);
        if (port!=INVALID_HANDLE_VALUE) {
            DCB cfg={0}; cfg.DCBlength=sizeof(cfg); cfg.BaudRate=115200;
            cfg.ByteSize=8; cfg.fBinary=TRUE; SetCommState(port,&cfg);
        }
    }
    uint32_t initial=_mm_getcsr(), arithmetic=1, flags=2, lanes=3, compare=4, count=0;
    uint32_t chains=7;
    for (unsigned mode=0;mode<32;mode++) {
        uint32_t csr=0x1f80|((mode&3)<<13)|((mode&4)<<3)|((mode&8)<<12)|((mode&16)<<2);
        for (unsigned i=0;i<sizeof(values)/4;i++) {
            for (unsigned j=0;j<sizeof(values)/4;j++) {
                Vec in={{values[i],0x80000001,0x01000001,0x7fffffff}},out;
                uint32_t a=values[i], b=values[j], status, trunc;
                uint64_t cc;
#define CHECK(op) do { \
    __asm__ volatile("ldmxcsr %2; movups %3,%%xmm1; movd %4,%%xmm2; " \
        op " %%xmm2,%%xmm1; movups %%xmm1,%0; stmxcsr %1" \
        : "=m"(out),"=m"(status):"m"(csr),"m"(in),"r"(b):"xmm1","xmm2","memory"); \
    arithmetic=hash(arithmetic,out); flags=mix(flags,status); \
} while (0)
                CHECK("addss"); CHECK("subss"); CHECK("mulss"); CHECK("divss");
                __asm__ volatile("ldmxcsr %3; movd %4,%%xmm1; comiss %5,%%xmm1; "
                    "pushfq; popq %0; cvttss2si %%xmm1,%1; stmxcsr %2"
                    :"=&r"(cc),"=r"(trunc),"=m"(status):"m"(csr),"r"(a),"m"(b)
                    :"xmm1","memory","cc");
                compare=mix(mix(compare,cc&0x8d5),trunc); flags=mix(flags,status);
                __asm__ volatile("ldmxcsr %2; movd %3,%%xmm1; movss %4,%%xmm2; "
                    "cvtdq2ps %%xmm1,%%xmm1; mulss %4,%%xmm1; addss %%xmm2,%%xmm1; "
                    "movups %%xmm1,%0; stmxcsr %1"
                    :"=m"(out),"=m"(status):"m"(csr),"r"(a),"m"(b)
                    :"xmm1","xmm2","memory");
                lanes=hash(lanes,out); flags=mix(flags,status);
                __asm__ volatile("ldmxcsr %2; movd %3,%%xmm1; movups %4,%%xmm1; "
                    "cvtdq2ps %%xmm1,%%xmm1; movups %%xmm1,%0; stmxcsr %1"
                    :"=m"(out),"=m"(status):"m"(csr),"r"(b),"m"(in):"xmm1","memory");
                lanes=hash(lanes,out); flags=mix(flags,status); count++;
                /* Exercise live sources, operand reversal, zero and cold exits
                 * between operations. Check upper lanes and status as well. */
                Vec rhs={{b,0x12345678,0x87654321,0xfedcba98}},extra;
                __asm__ volatile("ldmxcsr %3; movups %4,%%xmm1; movups %5,%%xmm2; "
                    "movaps %%xmm2,%%xmm3; mulss %%xmm1,%%xmm3; "
                    "subss %%xmm3,%%xmm1; addss %%xmm2,%%xmm1; "
                    "mulss %%xmm1,%%xmm1; subss %%xmm1,%%xmm3; "
                    "divss %%xmm3,%%xmm2; mulss %%xmm2,%%xmm1; "
                    "addss %%xmm3,%%xmm1; mulss %%xmm1,%%xmm3; "
                    "movups %%xmm1,%0; movups %%xmm3,%1; stmxcsr %2"
                    :"=m"(out),"=m"(extra),"=m"(status):"m"(csr),"m"(in),"m"(rhs)
                    :"xmm1","xmm2","xmm3","memory");
                chains=mix(hash(hash(chains,out),extra),status);
            }
        }
    }
    _mm_setcsr(initial);
    char s[160];
    int n=wsprintfA(s,"%u arithmetic=%08x compare=%08x lanes=%08x flags=%08x chains=%08x mem=%08x DONE\n",
                   count,arithmetic,compare,lanes,flags,chains,memory_checks());
    DWORD bytes; WriteFile(GetStdHandle(STD_OUTPUT_HANDLE),s,n,&bytes,NULL);
    if (port!=INVALID_HANDLE_VALUE) {
        DWORD written; WriteFile(port,s,n,&written,NULL); CloseHandle(port);
    }
    ExitProcess(0);
}
