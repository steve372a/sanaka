/* SPDX-License-Identifier: LGPL-2.1-or-later
 * Only linked into the x86 system lab builds. Do not keep any extra TB
 * pointers: the existing jump cache still owns invalidation and remaps. */
#include "accel/tcg/internal-common.h"
#include "exec/helper-proto-common.h"
#include SANAKA_HASH_HEADER

/* X86_STATE_KEY */
const void *sn_lookup_fallback(CPUArchState *env);
static bool sn_use_traces;

static void __attribute__((constructor)) sn_dispatch_init(void)
{
    sn_use_traces = g_strcmp0(g_getenv("SANAKA_HOT_TB"), "1") == 0;
}

const void *HELPER(lookup_tb_ptr)(CPUArchState *env)
{
    CPUState *cpu = env_cpu(env);
    TCGTBCPUState state = x86_get_tb_cpu_state(cpu);
    CPUJumpCache *jc = cpu->tb_jmp_cache;
    unsigned slot = tb_jmp_cache_hash_func(state.pc);
    TranslationBlock *tb = qatomic_read(&jc->array[slot].tb);

    if (likely(tb && jc->array[slot].pc == state.pc &&
               tb->cs_base == state.cs_base && tb->flags == state.flags &&
               tb_cflags(tb) == curr_cflags(cpu) && !sn_use_traces &&
               QTAILQ_EMPTY(&cpu->breakpoints) &&
               !qemu_loglevel_mask(CPU_LOG_TB_CPU | CPU_LOG_EXEC))) {
        cpu->neg.can_do_io = true;
        return tb->tc.ptr;
    }
    return sn_lookup_fallback(env);
}
