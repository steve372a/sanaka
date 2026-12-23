"""Bounded per-table fill log for the optional Android TCG build."""
from simd import once


def stage_sparse_tlb(tlb):
    # The fast table is private to cputlb.c. Keep its entry stride and mask
    # unchanged. The extra bytes have the same allocation lifetime as the table.
    anchor = 'static void tlb_mmu_resize_locked(CPUTLBDesc *desc, CPUTLBDescFast *fast,'
    tlb = once(tlb, anchor, 'static bool tlb_mmu_resize_locked(CPUTLBDesc *desc, CPUTLBDescFast *fast,')
    anchor = '/**\n * tlb_mmu_resize_locked()'
    tlb = once(tlb, anchor, '''/* Every slot installed since the last flush, including duplicates. A
 * victim swap can also install an entry into a previously empty slot.
 * The lock and the lifetime of fast->table cover this trailer as well. */
typedef struct SnFillLog {
    uint32_t count;
    uint32_t slot[63];
} SnFillLog;
#define SN_TRAILER DIV_ROUND_UP(sizeof(SnFillLog), sizeof(CPUTLBEntry))
static inline SnFillLog *sn_log_for(CPUTLBDescFast *fast)
{
    return (SnFillLog *)(fast->table + tlb_n_entries(fast));
}

static inline void sn_log_fill(CPUTLBDescFast *fast, size_t index)
{
    SnFillLog *log = sn_log_for(fast);
    if (log->count < ARRAY_SIZE(log->slot)) {
        log->slot[log->count++] = index;
    }
}

''' + anchor)
    tlb = once(tlb, '        return;\n    }\n\n    g_free(fast->table);',
               '        return false;\n    }\n\n    g_free(fast->table);')
    alloc = 'g_try_new(CPUTLBEntry, new_size);'
    if tlb.count(alloc) != 2:
        raise ValueError('Unexpected TLB allocation paths')
    tlb = tlb.replace(alloc, 'g_try_new(CPUTLBEntry, new_size + SN_TRAILER);')
    tlb = once(tlb, 'g_new(CPUTLBEntry, n_entries);', 'g_new(CPUTLBEntry, n_entries + SN_TRAILER);')
    anchor = '}\n\nstatic void tlb_mmu_flush_locked(CPUTLBDesc *desc, CPUTLBDescFast *fast)'
    tlb = once(tlb, anchor, '''    return true;
}

static void tlb_mmu_flush_locked(CPUTLBDesc *desc, CPUTLBDescFast *fast,
                                 bool fresh)''')
    tlb = once(tlb, '    memset(fast->table, -1, sizeof_tlb(fast));', '''    SnFillLog *log = sn_log_for(fast);
    if (fresh || log->count >= ARRAY_SIZE(log->slot)) {
        memset(fast->table, -1, sizeof_tlb(fast));
    } else {
        for (unsigned i = 0; i < log->count; i++) {
            memset(&fast->table[log->slot[i]], -1, sizeof(CPUTLBEntry));
        }
    }
    log->count = 0;
#ifdef SANAKA_CHECK_TLB
    for (size_t i = 0; i < tlb_n_entries(fast); ++i) {
        const CPUTLBEntry *te = &fast->table[i];
        if (te->addr_read != -1 || te->addr_write != -1 || te->addr_code != -1) {
            abort();
        }
    }
#endif''')
    tlb = once(tlb, '''    tlb_mmu_resize_locked(desc, fast, now);
    tlb_mmu_flush_locked(desc, fast);''', '''    bool fresh = tlb_mmu_resize_locked(desc, fast, now);
    tlb_mmu_flush_locked(desc, fast, fresh);''')
    tlb = once(tlb, '    tlb_mmu_flush_locked(desc, fast);', '    tlb_mmu_flush_locked(desc, fast, true);')
    tlb = once(tlb, '    copy_tlb_helper_locked(te, &tn);', '''    sn_log_fill(cpu_tlb_fast(cpu, mmu_idx), index);
    copy_tlb_helper_locked(te, &tn);''')
    return once(tlb, '            copy_tlb_helper_locked(tlb, vtlb);', '''            sn_log_fill(cpu_tlb_fast(cpu, mmu_idx), index);
            copy_tlb_helper_locked(tlb, vtlb);''')
