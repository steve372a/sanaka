/* SPDX-License-Identifier: LGPL-2.1-or-later */
/* Same deterministic image filter on i386 and x86-64 Linux. No libc. */
typedef unsigned int u32;
static unsigned char image[2][768][1024];
static void output(char *p, unsigned n) {
#if defined(__i386__)
    __asm__ volatile("int $0x80" : : "a"(4), "b"(1), "c"(p), "d"(n) : "memory");
    __asm__ volatile("int $0x80" : : "a"(1), "b"(0) : "memory");
#else
    __asm__ volatile("syscall" : : "a"(1), "D"(1), "S"(p), "d"(n) : "rcx", "r11", "memory");
    __asm__ volatile("syscall" : : "a"(60), "D"(0) : "rcx", "r11", "memory");
#endif
    __builtin_unreachable();
}
__attribute__((force_align_arg_pointer)) void _start(void) {
    u32 state = 1;
    for (int y = 0; y < 768; ++y) {
        for (int x = 0; x < 1024; ++x) {
            state = state * 1664525u + 1013904223u;
            image[0][y][x] = state >> 24;
        }
    }
    for (int k = 0; k < 12; ++k) {
        unsigned char (*src)[1024] = image[k & 1], (*dst)[1024] = image[1 - (k & 1)];
        for (int y = 1; y < 767; ++y) {
            for (int x = 1; x < 1023; ++x) {
                dst[y][x] = (src[y-1][x] + src[y+1][x] + src[y][x-1] + src[y][x+1]
                         + 4 * src[y][x] + 4) >> 3;
            }
        }
    }
    /* Write actual pixels for independent comparison. */
    output((char *)image[0], sizeof(image[0]));
}
