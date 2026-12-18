/* Freestanding x86-64 Linux guest regression. Build with clang -O2 -static
 * -nostdlib -fno-stack-protector. Only writes anonymous test memory. */
typedef unsigned long Word;
typedef unsigned char Byte;

static long sys(Word nr, Word a, Word b, Word c, Word d, Word e, Word f)
{
    register Word r10 __asm__("r10") = d;
    register Word r8 __asm__("r8") = e;
    register Word r9 __asm__("r9") = f;
    long result;
    __asm__ volatile("syscall" : "=a"(result) : "a"(nr), "D"(a), "S"(b),
                     "d"(c), "r"(r10), "r"(r8), "r"(r9) : "rcx", "r11", "memory");
    return result;
}

#define LOG(s) sys(1, 1, (Word)(s), sizeof(s)-1, 0, 0, 0)
#define CHECK(exp) do { if (!(exp)) { LOG("FAIL " #exp "\n"); finish(1); } } while (0)
__attribute__((noreturn)) static void finish(int code)
{
    sys(60, code, 0, 0, 0, 0, 0);
    __builtin_unreachable();
}

static void check_widths(volatile Byte *p)
{
    /* Aligned and misaligned stores including cache lines and 4 KiB splits.
     * Check each byte as well as the sentinels surrounding each store. */
    Word value = 0xfedcba9876543210UL;
    for (int pos = 4080; pos < 4112; pos++) {
        for (int n = 1; n <= 8; n *= 2) {
            for (int i = -1; i <= n; ++i) p[pos+i] = 0x5a;
            switch (n) {
            case 1: __asm__ volatile("movb %b0,(%1)" :: "r"(value),"r"(p+pos):"memory"); break;
            case 2: __asm__ volatile("movw %w0,(%1)" :: "r"(value),"r"(p+pos):"memory"); break;
            case 4: __asm__ volatile("movl %k0,(%1)" :: "r"(value),"r"(p+pos):"memory"); break;
            case 8: __asm__ volatile("movq %0,(%1)" :: "r"(value),"r"(p+pos):"memory"); break;
            }
            for (int i = 0; i < n; ++i) CHECK(p[pos+i] == (Byte)(value >> (8*i)));
            /* Force consecutive x86 loads in the same block. Include negative
             * narrow values to exercise extension after an acquire load and
             * the unaligned/cross-page helper return path. */
            Word a, b, c;
#define LOAD_PAIR(z, s) __asm__ volatile(z "\n\t" s " (%3), %1\n\t" \
                   "movzbq -1(%3), %2" : "=&r"(a), "=&r"(b), "=&r"(c) : "r"(p+pos) : "memory")
            p[pos+n-1] |= 0x80;
            switch (n) {
            case 1: LOAD_PAIR("movzbq (%3), %0", "movsbq"); break;
            case 2: LOAD_PAIR("movzwq (%3), %0", "movswq"); break;
            case 4: LOAD_PAIR("movl (%3), %k0", "movslq"); break;
            default: LOAD_PAIR("movq (%3), %0", "movq"); break;
            }
#undef LOAD_PAIR
            Word mask = ~0UL >> (64-8*n);
            Word expected = (value & mask) | (1UL << (8*n-1));
            CHECK(a == expected && b == (expected | ~mask) && c == 0x5a);
            CHECK(p[pos-1] == 0x5a && p[pos+n] == 0x5a);
        }
    }
    LOG("PASS 128 width and alignment cases\n");
}

__attribute__((force_align_arg_pointer)) void _start(void)
{
    long memory = sys(9, 0, 8192, 3, 0x21, -1, 0);
    CHECK(memory > 0);
    check_widths((volatile Byte *)memory);
    volatile Word *shared = (volatile Word *)memory;
    long child = sys(57, 0, 0, 0, 0, 0, 0);
    CHECK(child >= 0);
    Word mask = child ? 1 : 2;
    CHECK(sys(203, 0, sizeof(mask), (Word)&mask, 0, 0, 0) == 0);
    /* x86 message passing, ordinary MOV operations on separate lines.
     * The sequence number must not become visible ahead of either payload. */
    for (Word i = 1; i <= 50000; i++) {
        if (child) {
            while (shared[24] != i-1) __asm__ volatile("pause");
            shared[0] = i;
            shared[8] = ~i;
            shared[16] = i;
        } else {
            while (shared[16] != i) __asm__ volatile("pause");
            CHECK(shared[0] == i && shared[8] == ~i);
            shared[24] = i;
        }
    }
    if (!child) finish(0);
    int status = -1;
    CHECK(sys(61, child, (Word)&status, 0, 0, 0, 0) == child && status == 0);
    LOG("PASS 50000 cross-CPU messages\n");
    finish(0);
}
