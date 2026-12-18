/* SPDX-License-Identifier: LGPL-2.1-or-later
 * Only use a distinct translation key for frequently dispatched x86 blocks.
 * Cache no code pointers. QEMU owns page locks, chaining and invalidation. */
static inline void sn_select_trace(TCGTBCPUState *s)
{
    typedef struct { uint64_t pc; uint32_t flags; uint16_t hits; } SnHeat;
    static __thread SnHeat heat[4096];
    static __thread int enabled;
    if (!enabled) {
        enabled = g_strcmp0(g_getenv("SANAKA_HOT_TB"), "1") == 0 ? 1 : -1;
    }
    if (enabled < 0 || (s->cflags & ~(CF_PCREL | CF_PARALLEL | CF_CLUSTER_MASK))) {
        return;
    }
    SnHeat *h = &heat[(s->pc ^ (s->pc >> 12) ^ (s->pc >> 24)) & 4095];
    if (h->pc != s->pc || h->flags != s->flags) {
        *h = (SnHeat){s->pc, s->flags, 1};
    } else if (h->hits < 128) {
        h->hits++;
    } else {
        s->cflags |= CF_SANAKA_TRACE;
    }
}
