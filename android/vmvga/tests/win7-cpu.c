/* Fixed-work Win7 benchmark. Cross-compile with i686-w64-mingw32-gcc -O2 -msse2. */
#include <windows.h>
#include <immintrin.h>
#include <stdio.h>
#include <cpuid.h>
static unsigned pages[1024*1024];
static unsigned integer(unsigned x) {
    for(int i=0;i<28000000;i++) {
        x=x*1664525u+1013904223u;
        if(x&64)x^=x>>7;
        x=(x<<9)|(x>>23);
    }
    return x;
}
static unsigned walk(unsigned x) {
    for(int i=0;i<5000000;i++) x=pages[(x&1023)*1024];
    return x;
}
#define VECTOR_LOOP(T,SET,SHUF,SAD,MADD,SAT,ROUND,MUL,XOR,ADD) \
    T a=SET(x), b=SET(0x1d375433), c=SET(0x03810206); \
    for(int i=0;i<700000;i++) { \
        T p=SHUF(a,c), q=SAT(b,a), r=SAD(a,b); \
        b=XOR(MADD(a,b),MUL(p,b)); \
        a=ADD(ADD(ROUND(q,c),r),XOR(b,c)); \
        c=ADD(c,SET(0x01030705)); \
    } \
    unsigned y[sizeof(a)/4]; __builtin_memcpy(y,&a,sizeof(a)); \
    for(unsigned i=0;i<sizeof(y)/4;i++) x=x*31+y[i]; return x
__attribute__((target("ssse3"))) static unsigned sse(unsigned x) {
    VECTOR_LOOP(__m128i,_mm_set1_epi32,_mm_shuffle_epi8,_mm_sad_epu8,_mm_madd_epi16,
        _mm_maddubs_epi16,_mm_mulhrs_epi16,_mm_mul_epu32,_mm_xor_si128,_mm_add_epi32);
}
__attribute__((target("avx2"))) static unsigned avx2(unsigned x) {
    VECTOR_LOOP(__m256i,_mm256_set1_epi32,_mm256_shuffle_epi8,_mm256_sad_epu8,_mm256_madd_epi16,
        _mm256_maddubs_epi16,_mm256_mulhrs_epi16,_mm256_mul_epu32,_mm256_xor_si256,_mm256_add_epi32);
}
__attribute__((target("avx"))) static unsigned fp(unsigned x) {
    __m256 a=_mm256_set_ps(1,2,3,4,5,6,7,(float)x), b=_mm256_set1_ps(0.9999967f);
    for(int i=0;i<1300000;i++) a=_mm256_add_ps(_mm256_mul_ps(a,b),_mm256_set1_ps(0.0013f));
    unsigned y[8]; __builtin_memcpy(y,&a,32);
    for(int i=0;i<8;i++) x=x*31+y[i];
    return x;
}
__attribute__((target("avx2"))) static unsigned packed(unsigned x) {
    __m256i a=_mm256_set1_epi32(x), b=_mm256_set_epi32(8,4,11,3,1,2,6,5);
    for(unsigned i=0;i<600000;i++) {
        __m256i c=_mm256_permutevar8x32_epi32(a,b);
        __m256i d=_mm256_mulhi_epi16(a,b);
        b=_mm256_add_epi32(_mm256_hadd_epi32(b,c),_mm256_set1_epi32(0x263091));
        a=_mm256_xor_si256(_mm256_add_epi32(c,b),_mm256_packs_epi32(d,c));
    }
    unsigned y[8];__builtin_memcpy(y,&a,32);
    for(int i=0;i<8;i++)x=x*31+y[i];return x;
}
__attribute__((target("avx,fma"))) static unsigned fused(unsigned x) {
    __m256 a=_mm256_set_ps(1,2,3,4,5,6,7,(float)x), b=_mm256_set1_ps(1.0000013f);
    for(int i=0;i<600000;i++){
        a=_mm256_div_ps(_mm256_fmadd_ps(a,b,_mm256_set1_ps(.00001f)),_mm256_set1_ps(1.0000021f));
    }
    unsigned y[8];__builtin_memcpy(y,&a,32);
    for(int i=0;i<8;i++)x=x*31+y[i];return x;
}
static HANDLE serial;
static void report(const char *line) {
    DWORD n;
    puts(line); fflush(stdout);
    if(serial!=INVALID_HANDLE_VALUE) {
        WriteFile(serial,line,(DWORD)strlen(line),&n,0);
        WriteFile(serial,"\n",1,&n,0);
    }
}
static void run(const char *name, unsigned (*fn)(unsigned)) {
    LARGE_INTEGER f,t,u; char buf[96];
    QueryPerformanceFrequency(&f);
    QueryPerformanceCounter(&t);
    unsigned value=fn(17);
    QueryPerformanceCounter(&u);
    snprintf(buf,sizeof(buf),"%s %lu us %08x",name,(unsigned long)((u.QuadPart-t.QuadPart)*1000000/f.QuadPart),value);
    report(buf);
}
int main(void) {
    unsigned a,b,c,d;
    serial=CreateFileA("COM1",GENERIC_WRITE,0,NULL,OPEN_EXISTING,0,NULL);
    if(serial!=INVALID_HANDLE_VALUE) {
        DCB config={0}; config.DCBlength=sizeof(config);
        config.BaudRate=115200; config.ByteSize=8; config.fBinary=TRUE;
        SetCommState(serial,&config);
    }
    for(unsigned i=0;i<1024;i++)pages[i*1024]=(i*13+73)&1023;
    __cpuid(1,a,b,c,d);
    int ssse3=(c&bit_SSSE3)!=0, avx=0, wide=0, fma=(c&bit_FMA)!=0;
    if ((c&bit_AVX) && (c&bit_OSXSAVE)) {
        __asm__ volatile("xgetbv":"=a"(a),"=d"(d):"c"(0));
        avx=(a&6)==6;
        if(avx && __get_cpuid_count(7,0,&a,&b,&c,&d))wide=(b&bit_AVX2)!=0;
    }
    report("SANAKA CPU v2");
    for(int i=0;i<4;i++) {
        run("integer",integer); run("pages",walk);
        if(ssse3)run("ssse3",sse);
        if(avx)run("avx",fp);
        if(wide)run("avx2",avx2);
        if(wide)run("packed",packed);
        if(avx && fma)run("fused",fused);
    }
    report("DONE");
    if(serial!=INVALID_HANDLE_VALUE)CloseHandle(serial);
    Sleep(8000);
    return 0;
}
