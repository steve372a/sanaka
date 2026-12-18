/* Freestanding x86-64 Linux. Exercise indirect calls and returns with four
 * targets. Verify each measured run against the scalar recurrence. */
typedef unsigned long Word;
typedef Word (*Step)(Word);
#define STEP(n) static __attribute__((noinline)) Word step##n(Word x) \
    { return (x * 33) ^ (n + 1); }
STEP(0)
STEP(1)
STEP(2)
STEP(3)
static Step volatile table[] = {step0, step1, step2, step3};

static void log_line(const char *s, Word bytes)
{
    Word result;
    __asm__ volatile("syscall" : "=a"(result) : "a"(1), "D"(1), "S"(s),
                     "d"(bytes) : "rcx", "r11", "memory");
}
#define LOG(s) log_line(s, sizeof(s) - 1)

__attribute__((force_align_arg_pointer,noreturn)) void _start(void)
{
    const Word count = 24000000;
    Word expected = 1;
    for (Word i = 0; i < count; i++) {
        expected = (expected * 33) ^ ((i & 3) + 1);
    }
    LOG("BRANCH BEGIN\n");
    for (int pass = 0; pass < 3; pass++) {
        Word x = 1;
        for (Word i = 0; i < count; i++) {
            x = table[i & 3](x);
        }
        if (x != expected) {
            LOG("FAIL indirect call result\n");
            __asm__ volatile("syscall" : : "a"(60), "D"(1) : "rcx", "r11", "memory");
            __builtin_unreachable();
        }
        LOG("PASS 24000000 indirect calls\n");
    }
    __asm__ volatile("syscall" : : "a"(60), "D"(0) : "rcx", "r11", "memory");
    __builtin_unreachable();
}
