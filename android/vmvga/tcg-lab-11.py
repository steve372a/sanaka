"""Build isolated ARM64 translator variants. Leave production and its PGO inputs intact."""
import argparse
import shutil
import boot_experiment as boot

here = boot.here


def replace(buf, old, new):
    if buf.count(old) != 1:
        raise ValueError('Unexpected QEMU source near ' + old[:80])
    return buf.replace(old, new)


def optimize_ir(text, constants=True, liveness=True, *, exitreq=True):
    if constants:
        text = replace(text, 'void tcg_func_start(TCGContext *s)',
                       (here/'tcg-constants.c.inc').read_text('utf8') + '\nvoid tcg_func_start(TCGContext *s)')
        start = text.index('    /* No constant temps have been previously allocated. */')
        end = text.index('    s->nb_ops = 0;', start)
        text = replace(text, text[start:end], '    memset(sn_const.head, 0, sizeof(sn_const.head));\n\n')
        start = text.index('    GHashTable *h = s->const_table[type];')
        end = text.index('\n}', start)
        text = replace(text, text[start:end], '    return sn_constant(s, type, val);')
    if liveness:
        anchor = '    for (int i = s->nb_globals; i < nb_temps; ++i) {\n        s->temps[i].state_ptr = NULL;'
        guard = ' && arg_label(prev->args[0]) == s->exitreq_label' if exitreq else ''
        text = replace(text, anchor, '''    /* A lone final exit has no temporary operands. With no
     * other label, every TEMP_TB is used in at most one extended block. */
    TCGOp *tail = QTAILQ_LAST(&s->ops);
    TCGOp *prev = tail ? QTAILQ_PREV(tail, link) : NULL;
    if (!s->nb_labels || (s->nb_labels == 1 && tail && tail->opc == INDEX_op_exit_tb &&
                          prev && prev->opc == INDEX_op_set_label''' + guard + ''')) {
        for (int i = s->nb_globals; i < nb_temps; i++) {
            if (s->temps[i].kind == TEMP_TB) {
                s->temps[i].kind = TEMP_EBB;
            }
        }
        return;
    }
''' + anchor)
    return text


def specialize_dispatch(generic, target, cpu_source, hash_header):
    """Keep the existing slow path and reuse this revision's x86 state key."""
    cpu = cpu_source.read_text('utf8')
    key = cpu[cpu.index('static TCGTBCPUState x86_get_tb_cpu_state('):
              cpu.index('static void x86_cpu_synchronize_from_tb(')]
    slow = 'const void *sn_lookup_fallback(CPUArchState *env)'
    body = replace(generic.read_text('utf8'), 'const void *HELPER(lookup_tb_ptr)(CPUArchState *env)',
                   slow + ';\n' + slow)
    generic.write_text(body, encoding='utf8', newline='\n')
    insert = (here / 'tcg-dispatch.c.inc').read_text('utf8')
    insert = replace(insert, '/* X86_STATE_KEY */', key)
    insert = replace(insert, 'SANAKA_HASH_HEADER', '"' + hash_header + '"')
    anchor = '#include "exec/log.h"'
    body = replace(target.read_text('utf8'), anchor, anchor + '\n' + insert)
    target.write_text(body, encoding='utf8', newline='\n')


def lazy_flush(path, target):
    """Use generations only for local address-space changes, never remote invalidation."""
    header = path / 'tb-jmp-cache.h'
    text = replace(header.read_text('utf8'), '} CPUJumpCache;', '''    /* Only this vCPU can access or advance the address-space generation.
     * Global TB invalidations still atomically clear the original pointers. */
    uint32_t generation;
    uint32_t tag[TB_JMP_CACHE_SIZE];
} CPUJumpCache;''')
    header.write_text(text, encoding='utf8', newline='\n')
    tlb = path / 'cputlb.c'
    text = tlb.read_text('utf8')
    if text.count('tcg_flush_jmp_cache(cpu);') != 2:
        raise ValueError('Review local jump-cache flush sites')
    text = text.replace('tcg_flush_jmp_cache(cpu);', 'sn_flush_local(cpu);')
    anchor = 'static void tb_jmp_cache_clear_page(CPUState *cpu, vaddr page_addr)'
    text = replace(text, anchor, '''static inline void sn_flush_local(CPUState *cpu)
{
    CPUJumpCache *jc = cpu->tb_jmp_cache;
    assert_cpu_is_self(cpu);
    if (jc && unlikely(++jc->generation == 0)) {
        /* An old tag could compare equal again. Forget all old pointers. */
        tcg_flush_jmp_cache(cpu);
    }
}

''' + anchor)
    tlb.write_text(text, encoding='utf8', newline='\n')
    cpu = path / 'cpu-exec.c'
    text = cpu.read_text('utf8')
    for index in ('hash', 'h'):
        line = f'jc->array[{index}].pc = s.pc;'
        indent = '    ' if index == 'hash' else '                '
        text = replace(text, line, f'jc->tag[{index}] = jc->generation;\n' + indent + line)
    text = replace(text, 'jc->array[hash].pc == s.pc &&',
                   'jc->tag[hash] == jc->generation && jc->array[hash].pc == s.pc &&')
    cpu.write_text(text, encoding='utf8', newline='\n')
    text = replace(target.read_text('utf8'), 'jc->array[slot].pc == state.pc &&',
                   'jc->tag[slot] == jc->generation && jc->array[slot].pc == state.pc &&')
    target.write_text(text, encoding='utf8', newline='\n')


def fast_fetch(path):
    """Avoid a host RAMBlock search on an exact executable RAM TLB hit."""
    tlb = path / 'cputlb.c'
    text = tlb.read_text('utf8')
    anchor = '''    (void)probe_access_internal(env_cpu(env), addr, 1, MMU_INST_FETCH,
                                cpu_mmu_index(env_cpu(env), true), false,'''
    text = replace(text, anchor, '''    CPUState *cpu = env_cpu(env);
    int idx = cpu_mmu_index(cpu, true);
    uintptr_t slot = tlb_index(cpu, idx, addr);
    CPUTLBEntry *e = &cpu_tlb_fast(cpu, idx)->table[slot];
    /* An exact tag excludes MMIO, watchpoints, subpage checks, and any
     * forced-slow flags. ROMD has a different xlat_offset convention. */
    if (likely(tlb_read_idx(e, MMU_INST_FETCH) == (addr & TARGET_PAGE_MASK))) {
        full = &cpu->neg.tlb.d[idx].fulltlb[slot];
        if (likely(full->lg_page_size >= TARGET_PAGE_BITS &&
                   memory_region_is_ram(full->section->mr))) {
            *hostp = (void *)((uintptr_t)addr + e->addend);
            return addr + full->xlat_offset;
        }
    }
    (void)probe_access_internal(cpu, addr, 1, MMU_INST_FETCH,
                                idx, false,''')
    tlb.write_text(text, encoding='utf8', newline='\n')

    maint = path / 'tb-maint.c'
    body = maint.read_text('utf8')
    invalidate = body.index('qatomic_set(&tb->cflags, tb->cflags | CF_INVALID);')
    if invalidate > body.index('        tb_jmp_cache_inval_tb(tb);'):
        raise ValueError('Changed TB invalidation ordering')
    body = replace(body, '''        /* A TB may be at any virtual address */
        CPU_FOREACH(cpu) {
            tcg_flush_jmp_cache(cpu);
        }''', '''        /* CF_INVALID was set atomically before removing this block.
         * Aliases are rejected by the exact cflags tests in both lookup
         * paths. A region reset still clears *all* pointers before reuse. */
        assert(tb_cflags(tb) & CF_INVALID);
        return;''')
    maint.write_text(body, encoding='utf8', newline='\n')


def page_walk(work):
    """Keep the physical page-table walk cache across guest CR3 switches."""
    def stage(name, old, new):
        src = boot.arm / 'qemu/target/i386' / name
        dst = work / 'src/target/i386' / name
        dst.parent.mkdir(parents=True, exist_ok=True)
        dst.write_text(replace(src.read_text('utf8'), old, new), encoding='utf8', newline='\n')

    stage('helper.c', '''        tlb_flush(env_cpu(env));
    }
}

void cpu_x86_update_cr4''', '''        /* CR3 selects guest virtual mappings. Physical accesses for
         * walking the tables do not depend on CR3. Keep full flushes for
         * nested guests and all changes to CR0/CR4/A20 or the RAM map. */
        if (env->hflags & HF_GUEST_MASK) {
            tlb_flush(env_cpu(env));
        } else {
            tlb_flush_by_mmuidx(env_cpu(env),
                                ((1u << NB_MMU_MODES) - 1) & ~(1u << MMU_PHYS_IDX));
        }
    }
}

void cpu_x86_update_cr4''')
    stage('tcg/system/excp_helper.c', '    inout->gaddr = addr;', '''    inout->gaddr = addr;
    /* Match the exact writable RAM tag, never mask off flags. Re-read the
     * PTE itself on every walk, including after page table edits. */
    if (inout->ptw_idx == MMU_PHYS_IDX) {
        CPUTLBDescFast *f = cpu_tlb_fast(env_cpu(inout->env), MMU_PHYS_IDX);
        uintptr_t i = (addr >> TARGET_PAGE_BITS) & (f->mask >> CPU_TLB_ENTRY_BITS);
        CPUTLBEntry *e = &f->table[i];
        if (likely(qatomic_read(&e->addr_write) == (addr & TARGET_PAGE_MASK))) {
            inout->haddr = (void *)((uintptr_t)addr + e->addend);
            return true;
        }
    }''')


def acquire_loads(root, text):
    backend = root / 'tcg/aarch64/tcg-target.c.inc'
    anchor = '    tcg_out_ld_helper_ret(s, lb, false, &ldst_helper_param);'
    body = replace(backend.read_text('utf8'), anchor, anchor + '''
    if (lb->acquire_load) {
        tcg_out_mb(s, TCG_MO_LD_LD);
    }''')
    backend.write_text(body, encoding='utf8', newline='\n')
    text = replace(text, '    bool release_store;', '    bool release_store;\n    bool acquire_load;')
    anchor = 'static void tcg_reg_alloc_op(TCGContext *s, const TCGOp *op)'
    text = replace(text, anchor, (here/'tcg-load.c.inc').read_text('utf8') + '\n' + anchor)
    anchor = '            if (op->opc == INDEX_op_qemu_st &&\n                sanaka_release_pair'
    text = replace(text, anchor, '''            if (op->opc == INDEX_op_qemu_ld &&
                sn_load_pair(s, op, sn_next_memory_op(op, true))) {
                sn_ldar(s, type, new_args[0], new_args[1], new_args[2]);
                break;
            }
''' + anchor)
    anchor = 'if (!sanaka_release_pair(s, op, QTAILQ_NEXT(op, link))) {'
    return replace(text, anchor, '''if (!sanaka_release_pair(s, op, QTAILQ_NEXT(op, link)) &&
                !sn_load_pair(s, sn_next_memory_op(op, false), op)) {''')


def parallel_pause(work):
    """End PAUSE with normal TB chaining when the other vCPU runs independently."""
    path = 'target/i386/tcg/emit.c.inc'
    src = (boot.arm / 'qemu' / path).read_text('utf8')
    anchor = '''static void gen_PAUSE(DisasContext *s, X86DecodedInsn *decode)
{'''
    src = replace(src, anchor, anchor + '''
    uint32_t cf = tb_cflags(s->base.tb);
    /* A normal chain retains the next TB's exit/interrupt check. Keep
     * the scheduler handoff for serial execution, debugging and icount. */
    if (s->jmp_opt && !s->base.plugin_enabled && (cf & CF_PARALLEL) &&
        !(cf & (CF_USE_ICOUNT | CF_SINGLE_STEP | CF_NO_GOTO_PTR | CF_NOIRQ |
                CF_BP_PAGE | CF_COUNT_MASK)) && !(s->flags & HF_GUEST_MASK)) {
        gen_update_cc_op(s);
        gen_jmp_rel_csize(s, 0, 0);
        return;
    }''')
    (work / 'src' / path).write_text(src, encoding='utf8', newline='\n')


def batch_scsi(work):
    """Use QEMU's virtio-style deferred submission only for consecutive disk reads."""
    path = 'hw/scsi/mptsas.c'
    src = (boot.arm / 'qemu' / path).read_text('utf8')
    src = replace(src, '#include "scsi/constants.h"',
                  '#include "scsi/constants.h"\n#include "qemu/defer-call.h"')
    src = replace(src, 'static void mptsas_fetch_request(MPTSASState *s)', '''static void sn_end_reads(unsigned *reads)
{
    if (*reads) {
        *reads = 0;
        defer_call_end();
    }
}

static void mptsas_fetch_request(MPTSASState *s, unsigned *reads)''')
    anchor = '        mptsas_process_scsi_io_request(s, (MPIMsgSCSIIORequest *)req, addr);'
    src = replace(src, anchor + '\n    } else {', '''        MPIMsgSCSIIORequest *io = (MPIMsgSCSIIORequest *)req;
        /* Never carry a batch over a write, flush, task management
         * request, FIFO drain or reset. No extra wait for a lone read. */
        if (io->CDB[0] == READ_10 || io->CDB[0] == READ_16) {
            if (!(*reads)++) {
                defer_call_begin();
            }
        } else {
            sn_end_reads(reads);
        }
        mptsas_process_scsi_io_request(s, io, addr);
        if (*reads == 16) {
            sn_end_reads(reads);
        }
    } else {
        sn_end_reads(reads);''')
    src = replace(src, '''    while (!MPTSAS_FIFO_EMPTY(s, request_post)) {
        mptsas_fetch_request(s);
    }''', '''    unsigned reads = 0;
    while (!MPTSAS_FIFO_EMPTY(s, request_post)) {
        mptsas_fetch_request(s, &reads);
    }
    sn_end_reads(&reads);''')
    dst = work / 'src' / path
    dst.parent.mkdir(parents=True, exist_ok=True)
    dst.write_text(src, encoding='utf8', newline='\n')


def widen_dispatch(path, target):
    """More page buckets, same 64 entries per INVLPG. Key and generation share a line."""
    header = path / 'tb-jmp-cache.h'
    body = replace(header.read_text('utf8'), '#define TB_JMP_CACHE_BITS 12',
                   '#define TB_JMP_CACHE_BITS 15')
    body = replace(body, '    uint32_t tag[TB_JMP_CACHE_SIZE];', '')
    body = replace(body, '        vaddr pc;', '        vaddr pc;\n        uint32_t tag;')
    body = replace(body, 'physical[16384]', 'physical[65536]')
    header.write_text(body, encoding='utf8', newline='\n')
    hashfile = path / 'tb-hash.h'
    body = replace(hashfile.read_text('utf8'), '#define TB_JMP_PAGE_BITS (TB_JMP_CACHE_BITS / 2)',
                   '#define TB_JMP_PAGE_BITS 6')
    body = replace(body, 'page ^ (page >> TB_JMP_PAGE_BITS) ^ (page >> 12)',
                   'page ^ (page >> 9) ^ (page >> 18)')
    hashfile.write_text(body, encoding='utf8', newline='\n')
    cpu = path / 'cpu-exec.c'
    body = replace(cpu.read_text('utf8'), '(phys_pc ^ (phys_pc >> 14) ^ (phys_pc >> 28)) & 16383',
                   '(phys_pc ^ (phys_pc >> 16) ^ (phys_pc >> 32)) & 65535')
    body = replace(body, 'jc->tag[h]', 'jc->array[h].tag')
    if body.count('jc->tag[hash]') != 2:
        raise ValueError('Unexpected dispatch cache access')
    cpu.write_text(body.replace('jc->tag[hash]', 'jc->array[hash].tag'), encoding='utf8', newline='\n')
    body = replace(target.read_text('utf8'), 'jc->tag[slot]', 'jc->array[slot].tag')
    target.write_text(body, encoding='utf8', newline='\n')


def reserve_blocks(path, physical_bits=14):
    """Size the initial hash for a large boot. Keep normal resizing and resets."""
    maint = path / 'tb-maint.c'
    body = replace(maint.read_text('utf8'),
                   'qht_init(&tb_ctx.htable, tb_cmp, CODE_GEN_HTABLE_SIZE, mode);',
                   'qht_init(&tb_ctx.htable, tb_cmp, 1u << 20, mode);')
    maint.write_text(body, encoding='utf8', newline='\n')
    if physical_bits == 14:
        return
    cache = path / 'tb-jmp-cache.h'
    entries = 1 << physical_bits
    body = replace(cache.read_text('utf8'), 'physical[16384]', f'physical[{entries}]')
    cache.write_text(body, encoding='utf8', newline='\n')
    cpu = path / 'cpu-exec.c'
    body = cpu.read_text('utf8')
    for k in ('phys_pc', 'pc'):
        body = replace(body, f'({k} ^ ({k} >> 14) ^ ({k} >> 28)) & 16383',
                       f'({k} ^ ({k} >> {physical_bits}) ^ ({k} >> {physical_bits*2})) & {entries-1}')
    cpu.write_text(body, encoding='utf8', newline='\n')


def prime_pair(root, *, separate=False):
    """Leave two eligible CPUs per vCPU, including a fallback for the boot vCPU."""
    ops = root / 'accel/tcg/tcg-accel-ops.c'
    anchor = '    if (CPU_COUNT(&fast) >= current_machine->smp.max_cpus + 1 &&'
    body = replace(ops.read_text('utf8'), anchor, '''    if (!io && current_cpu && current_machine->smp.max_cpus == 2 &&
        CPU_COUNT(&fast) >= 4 && CPU_COUNT(&fast) < CPU_COUNT(&allowed)) {
        int primary = -1, backup = -1, primaries = 0;
        for (int i = 0; i < CPU_SETSIZE; ++i) {
            if (!CPU_ISSET(i, &fast)) {
                continue;
            }
            if (capacity[i] == peak) {
                primary = i;
                primaries++;
            } else if (backup < 0 || capacity[i] > capacity[backup]) {
                backup = i;
            }
        }
        if (primaries == 1 && backup >= 0) {
            if (current_cpu->cpu_index == 0) {
                CPU_ZERO(&fast);
                CPU_SET(primary, &fast);
                CPU_SET(backup, &fast);
            } else {
                CPU_CLR(primary, &fast);
                CPU_CLR(backup, &fast);
            }
        }
    }
    if (CPU_COUNT(&fast) >= (io ? current_machine->smp.max_cpus + 1 : 2) &&''')
    if separate:
        # Both virtual CPUs run frequent short bursts at logon. Choose one
        # distinct physical core per vCPU, only during the existing boot window.
        body = replace(body, '                CPU_SET(backup, &fast);', '')
        body = replace(body, '''                CPU_CLR(primary, &fast);
                CPU_CLR(backup, &fast);''', '''                CPU_ZERO(&fast);
                CPU_SET(backup, &fast);''')
        body = replace(body, 'smp.max_cpus + 1 : 2)', 'smp.max_cpus + 1 : 1)')
        body = replace(body, '(io ? 20 : 90)', '(io ? 20 : 60)')
    ops.write_text(body, encoding='utf8', newline='\n')


def refill_dispatch(path, target):
    """Reuse the x86 lookup key on misses. Always retranslate via the instruction MMU."""
    cpu = path / 'cpu-exec.c'
    body = cpu.read_text('utf8')
    anchor = 'const void *sn_lookup_fallback(CPUArchState *env);'
    body = replace(body, anchor, '''const void *sn_refill(CPUState *cpu, TCGTBCPUState s, unsigned slot);
const void *sn_refill(CPUState *cpu, TCGTBCPUState s, unsigned slot)
{
    CPUJumpCache *jc = cpu->tb_jmp_cache;
    TranslationBlock *tb = tb_htable_lookup(cpu, s);
    if (!tb) {
        return tcg_code_gen_epilogue;
    }
    jc->tag[slot] = jc->generation;
    jc->array[slot].pc = s.pc;
    qatomic_set(&jc->array[slot].tb, tb);
    return tb->tc.ptr;
}

''' + anchor)
    anchor = '                qatomic_set(&jc->array[h].tb, tb);'
    body = replace(body, anchor, anchor + '''
                /* Prime the existing physical hint only after tb_link_page
                 * has returned the canonical block. No transient or MMIO TBs. */
                if (tb_page_addr1(tb) == -1 && tb_page_addr0(tb) != -1) {
                    tb_page_addr_t pc = tb_page_addr0(tb);
                    jc->physical[(pc ^ (pc >> 14) ^ (pc >> 28)) & 16383] = tb;
                }''')
    cpu.write_text(body, encoding='utf8', newline='\n')
    body = replace(target.read_text('utf8'), 'static bool sn_use_traces;', '''static bool sn_use_traces;
const void *sn_refill(CPUState *cpu, TCGTBCPUState s, unsigned slot);''')
    start = body.index('    if (likely(tb && jc->tag[slot]')
    end = body.index('\n}', start)
    body = replace(body, body[start:end], '''    if (unlikely(sn_use_traces || !QTAILQ_EMPTY(&cpu->breakpoints) ||
                 qemu_loglevel_mask(CPU_LOG_TB_CPU | CPU_LOG_EXEC))) {
        return sn_lookup_fallback(env);
    }
    cpu->neg.can_do_io = true;
    state.cflags = curr_cflags(cpu);
    if (likely(tb && jc->tag[slot] == jc->generation && jc->array[slot].pc == state.pc &&
               tb->cs_base == state.cs_base && tb->flags == state.flags &&
               tb_cflags(tb) == state.cflags)) {
        return tb->tc.ptr;
    }
    return sn_refill(cpu, state, slot);''')
    target.write_text(body, encoding='utf8', newline='\n')


def relaxed_acquire(text):
    # Pair only the existing TSO load/load edge. Explicit full barriers,
    # locked x86 operations and all store constraints stay intact.
    anchor = 'static const TCGOp *sn_next_memory_op('
    text = replace(text, anchor, '''#include <sys/auxv.h>
#include <asm/hwcap.h>
static uint32_t sn_acquire_opcode = 0x08dffc00u;
static void __attribute__((constructor)) sn_detect_rcpc(void)
{
    if ((getauxval(AT_HWCAP) & HWCAP_LRCPC) && !getenv("SANAKA_NO_RCPC")) {
        /* LDAPR permits a preceding unrelated STLR to remain outstanding. */
        sn_acquire_opcode = 0x38bfc000u;
    }
}

''' + anchor)
    return replace(text, 'tcg_out32(s, 0x08dffc00u | (size << 30)',
                   'tcg_out32(s, sn_acquire_opcode | (size << 30)')


def single_page_invalidation(path):
    """Elide the tree of locks only where the existing mask proves one-page coverage."""
    maint = path / 'tb-maint.c'
    body = maint.read_text('utf8')
    anchor = '''        page_collection_unlock(pages);
        /* Force execution of one insn next time.  */'''
    body = replace(body, anchor, '''        if (pages) {
            page_collection_unlock(pages);
        } else {
            page_unlock(p);
        }
        /* Force execution of one insn next time.  */''')
    anchor = '''            bool miss;
            page_lock(p);
            miss = p->first_tb && !(p->code_lines & code_line_mask(start, last));
            page_unlock(p);
            if (miss) {
                return;
            }'''
    body = replace(body, anchor, '''            page_lock(p);
            /* All cross-page TBs set every bit under this same lock.
             * A full mask may be a false positive: use the generic path.
             * Keep precise SMC handling, including release before longjmp. */
            if (p->code_lines != UINT64_MAX) {
                if (!p->first_tb || (p->code_lines & code_line_mask(start, last))) {
                    tb_invalidate_phys_page_range__locked(cpu, NULL, p, start, last, ra);
                }
                page_unlock(p);
                return;
            }
            page_unlock(p);''')
    maint.write_text(body, encoding='utf8', newline='\n')


def fixed_tlb(root, bits):
    """Use a fixed direct-mapped TLB so ARM64 can extract the index in parallel
    with loading the table pointer. Keep all tags, permissions and slow paths."""
    if bits not in (8, 9, 10, 11):
        raise ValueError('Unsupported fixed TLB size')
    tlb = root / 'accel/tcg/cputlb.c'
    text = tlb.read_text('utf8')
    text = replace(text, 'size_t n_entries = 1 << CPU_TLB_DYN_DEFAULT_BITS;',
                   f'size_t n_entries = 1 << {bits};')
    text = replace(text, '    tlb_mmu_resize_locked(desc, fast, now);',
                   f'    g_assert(tlb_n_entries(fast) == (1u << {bits}));')
    text = replace(text, 'static void tlb_mmu_resize_locked(',
                   'static void G_GNUC_UNUSED tlb_mmu_resize_locked(')
    tlb.write_text(text, encoding='utf8', newline='\n')
    backend = root / 'tcg/aarch64/tcg-target.c.inc'
    body = backend.read_text('utf8')
    start = body.index('        /* Load CPUTLBDescFast.{mask,table}')
    end = body.index('        /* Load the tlb comparator', start)
    body = replace(body, body[start:end], f'''        /* TLB table is per-CPU, and cannot be cached across a helper.
         * Extract bits [PAGE_BITS, PAGE_BITS+{bits}) without a mask load. */
        tcg_out_ld(s, TCG_TYPE_PTR, TCG_REG_TMP1, TCG_AREG0,
                   tlb_mask_table_ofs(s, mem_index) + offsetof(CPUTLBDescFast, table));
        tcg_out_ubfm(s, TCG_TYPE_I64, TCG_REG_TMP0, addr_reg,
                     TARGET_PAGE_BITS, TARGET_PAGE_BITS + {bits - 1});
        tcg_out_insn(s, addsub_realshift, ADD_LSL, TCG_TYPE_I64,
                     TCG_REG_TMP1, TCG_REG_TMP1, TCG_REG_TMP0, CPU_TLB_ENTRY_BITS);

''')
    backend.write_text(body, encoding='utf8', newline='\n')


def pin_tables(root):
    """Keep the two most frequently read SoftMMU bases in callee-saved registers.

    Only for fixed tables. Contents, including dirty bits and permissions, are
    always reloaded. On a TCG re-entry we reload both bases for the current CPU.
    """
    if 'tlb_mmu_resize_locked(desc, fast, now);' in (root/'accel/tcg/cputlb.c').read_text('utf8'):
        raise ValueError('Cannot keep resizable TLB pointers in host registers')
    cpu = (boot.arm/'qemu/target/i386/cpu.h').read_text('utf8')
    if '#define MMU_USER64_IDX     2' not in cpu or '#define MMU_KNOSMAP64_IDX  4' not in cpu:
        raise ValueError('Review x86 TLB indices')
    backend = root / 'tcg/aarch64/tcg-target.c.inc'
    body = backend.read_text('utf8')
    anchor = '    tcg_out_mov(s, TCG_TYPE_PTR, TCG_AREG0, tcg_target_call_iarg_regs[0]);'
    body = replace(body, anchor, anchor + '''
    if (tcg_use_softmmu) {
        tcg_regset_set_reg(s->reserved_regs, TCG_REG_X27);
        tcg_regset_set_reg(s->reserved_regs, TCG_REG_X28);
        tcg_out_ld(s, TCG_TYPE_PTR, TCG_REG_X27, TCG_AREG0,
                   tlb_mask_table_ofs(s, 2) + offsetof(CPUTLBDescFast, table));
        tcg_out_ld(s, TCG_TYPE_PTR, TCG_REG_X28, TCG_AREG0,
                   tlb_mask_table_ofs(s, 4) + offsetof(CPUTLBDescFast, table));
    }''')
    start = body.index('        /* TLB table is per-CPU')
    end = body.index('        tcg_out_ubfm', start)
    body = replace(body, body[start:end], '''        TCGReg table = TCG_REG_TMP1;
        if (mem_index == 2) {
            table = TCG_REG_X27;
        } else if (mem_index == 4) {
            table = TCG_REG_X28;
        } else {
            tcg_out_ld(s, TCG_TYPE_PTR, table, TCG_AREG0,
                       tlb_mask_table_ofs(s, mem_index) + offsetof(CPUTLBDescFast, table));
        }
''')
    body = replace(body, 'TCG_REG_TMP1, TCG_REG_TMP1, TCG_REG_TMP0, CPU_TLB_ENTRY_BITS);',
                   'TCG_REG_TMP1, table, TCG_REG_TMP0, CPU_TLB_ENTRY_BITS);')
    backend.write_text(body, encoding='utf8', newline='\n')


def short_hash(path):
    """Mix both addresses and mode bits independently. Keep exact key checks."""
    header = path / 'tb-hash.h'
    body = replace(header.read_text('utf8'),
                   '    return qemu_xxhash8(phys_pc, pc, flags2, flags, cf_mask);', '''    uint64_t a = (uint64_t)phys_pc * UINT64_C(0x9e3779b97f4a7c15);
    uint64_t b = (uint64_t)pc * UINT64_C(0xc2b2ae3d27d4eb4f);
    uint64_t c = (flags2 ^ ((uint64_t)flags << 32) ^ cf_mask) *
                 UINT64_C(0x165667b19e3779f9);
    uint64_t h = (a ^ rol64(b, 23)) + c;
    return (uint32_t)(h >> 32) ^ (uint32_t)h;''')
    header.write_text(body, encoding='utf8', newline='\n')


def transform(folder, variant, profile):
    root = folder / 'arm-src'
    code = root / 'tcg/tcg.c'
    translator = root / 'accel/tcg/translate-all.c'
    text = code.read_text('utf8')
    trans = translator.read_text('utf8')
    sizes = {'small': 8, 'medium': 9, 'large': 10, 'pin': 9, 'compact': 8, 'roomy': 10}
    reserves = {'reserve': 14, 'physical': 17}
    half_frame = variant in sizes or variant in reserves or variant in (
        'budget', 'blend', 'local', 'thin', 'duo', 'solo', 'cadence', 'hash', 'split', 'splitlto')
    fusion = half_frame or variant in ('fusion', 'rcpc')
    framed = fusion or variant in ('frame', 'auto')
    hints = framed or variant in ('hint', 'pair', 'refill')
    loads = hints or variant in ('load', 'spin', 'queue', 'sample', 'wide')
    advanced = loads or variant in ('epoch', 'prime', 'walk', 'boost', 'fetch')
    if advanced or variant in ('jump', 'both'):
        specialize_dispatch(root / 'accel/tcg/cpu-exec.c',
                            folder.parent / 'src/target/i386/tcg/translate.c',
                            boot.arm / 'qemu/target/i386/tcg/tcg-cpu.c',
                            '../../../../arm64/arm-src/accel/tcg/tb-hash.h')
    if advanced:
        lazy_flush(root / 'accel/tcg', folder.parent / 'src/target/i386/tcg/translate.c')
    if loads or variant == 'fetch':
        fast_fetch(root / 'accel/tcg')
    if variant == 'wide':
        widen_dispatch(root / 'accel/tcg', folder.parent / 'src/target/i386/tcg/translate.c')
    if fusion or variant == 'refill':
        refill_dispatch(root / 'accel/tcg', folder.parent / 'src/target/i386/tcg/translate.c')
    if variant in reserves:
        reserve_blocks(root / 'accel/tcg', reserves[variant])
    if variant == 'local':
        single_page_invalidation(root / 'accel/tcg')
    if variant in sizes:
        fixed_tlb(root, sizes[variant])
    if variant in ('pin', 'compact', 'roomy'):
        pin_tables(root)
    if variant == 'hash':
        short_hash(root / 'accel/tcg')
    if variant == 'spin':
        parallel_pause(folder.parent)
    if fusion or variant == 'queue':
        batch_scsi(folder.parent)
    if variant == 'sample':
        ops = root / 'accel/tcg/tcg-accel-ops.c'
        anchor = 'int tcg_cpu_exec(CPUState *cpu)'
        body = replace(ops.read_text('utf8'), anchor, (here/'tcg-pc-sample.c.inc').read_text('utf8') + '\n' + anchor)
        body = replace(body, '    cpu_exec_start(cpu);',
                       '    sn_poll_samples(cpu->cpu_index);\n    cpu_exec_start(cpu);')
        ops.write_text(body, encoding='utf8', newline='\n')
    if variant in ('pair', 'duo', 'split', 'splitlto'):
        prime_pair(root, separate=variant.startswith('split'))
    if hints:
        ops = root / 'accel/tcg/tcg-accel-ops.c'
        anchor = 'int tcg_cpu_exec(CPUState *cpu)'
        hint = (here/'tcg-hint.c.inc').read_text('utf8')
        if framed:
            # Reserve ~4.7 ms or half the 60 Hz interval for display and input.
            # Accounting stays on the same wall-clock interval as the control.
            budget = '8333333' if half_frame else '12000000'
            if variant == 'cadence':
                # Two shorter scheduling intervals per display refresh.
                hint = replace(hint, 'G_USEC_PER_SEC / 60', 'G_USEC_PER_SEC / 120')
                budget = '6250000'
            hint = replace(hint, 'create(mgr, &tid, 1, 1000000000 / 60)',
                           f'create(mgr, &tid, 1, {budget})')
        body = replace(ops.read_text('utf8'), anchor, hint + '\n' + anchor)
        if variant == 'auto':
            body = replace(body, '    sanaka_boot_affinity(false);',
                           '    /* Leave the vCPU mask to Android for this comparison. */')
        body = replace(body, '    cpu_exec_start(cpu);',
                       '    int64_t start = sn_hint_begin();\n    cpu_exec_start(cpu);')
        body = replace(body, '    cpu_exec_end(cpu);',
                       '    cpu_exec_end(cpu);\n    if (start) {\n        sn_hint_finish(start);\n    }')
        ops.write_text(body, encoding='utf8', newline='\n')
    if loads:
        text = acquire_loads(root, text)
    if variant in ('rcpc', 'blend'):
        text = relaxed_acquire(text)
    if variant in ('walk', 'boost'):
        page_walk(folder.parent)
    if variant in ('prime', 'boost', 'solo'):
        ops = root / 'accel/tcg/tcg-accel-ops.c'
        body = ops.read_text('utf8')
        anchor = '    if (CPU_COUNT(&fast) >= current_machine->smp.max_cpus + 1 &&'
        body = replace(body, anchor, '''    /* Keep the boot processor on a distinct prime core only on
     * asymmetric hosts with enough other performance cores for workers. */
    if (!io && current_cpu && CPU_COUNT(&fast) >= current_machine->smp.max_cpus + 1) {
        cpu_set_t prime;
        CPU_ZERO(&prime);
        for (int i = 0; i < CPU_SETSIZE; ++i) {
            if (CPU_ISSET(i, &fast) && capacity[i] == peak) {
                CPU_SET(i, &prime);
            }
        }
        if (CPU_COUNT(&prime) == 1) {
            if (current_cpu->cpu_index == 0) {
                fast = prime;
            } else {
                for (int i = 0; i < CPU_SETSIZE; ++i) {
                    if (CPU_ISSET(i, &prime)) {
                        CPU_CLR(i, &fast);
                    }
                }
            }
        }
    }
    if (CPU_COUNT(&fast) >= (io ? current_machine->smp.max_cpus + 1 : 1) &&''')
        ops.write_text(body, encoding='utf8', newline='\n')
    if fusion or variant in ('fast', 'const', 'live', 'both'):
        text = optimize_ir(text, variant != 'live', variant != 'const')
    if profile:
        # Only lab builds pay the sampling overhead. Android's thread CPU
        # clock excludes descheduling, unlike an elapsed-time stopwatch.
        for p in (code, translator):
            shutil.copyfile(here/'tcg-sample.h', p.parent/'tcg-sample.h')
        trans = replace(trans, 'TBContext tb_ctx;', '''#include "tcg-sample.h"
__thread SnTimes sn_times;
TBContext tb_ctx;''')
        trans = replace(trans, '    tcg_func_start(tcg_ctx);', '''    sn_begin();
    tcg_func_start(tcg_ctx);''')
        trans = replace(trans, '    return tcg_gen_code(tcg_ctx, tb, pc);', '''    sn_mark(0);
    return tcg_gen_code(tcg_ctx, tb, pc);''')
        trans = replace(trans, '    existing_tb = tb_link_page(tb);', '''    existing_tb = tb_link_page(tb);
    sn_end(cpu->cpu_index);''')
        text = replace(text, 'TCGContext tcg_init_ctx;', '#include "tcg-sample.h"\nTCGContext tcg_init_ctx;')
        for i, anchor in enumerate(['    tcg_optimize(s);', '    liveness_pass_0(s);'], 1):
            text = replace(text, anchor, anchor + f'\n    sn_mark({i});')
        text = replace(text, '    tcg_reg_alloc_start(s);', '    sn_mark(3);\n    tcg_reg_alloc_start(s);')
        text = replace(text, '    /* Generate TB finalization at the end of block */', '    sn_mark(4);\n    /* Generate TB finalization at the end of block */')
        text = replace(text, '    return tcg_current_code_size(s);', '    sn_mark(5);\n    return tcg_current_code_size(s);')
    code.write_text(text,encoding='utf8',newline='\n')
    translator.write_text(trans,encoding='utf8',newline='\n')
    changed = {'accel/tcg/translate-all.c'} if profile else set()
    if fusion or variant == 'queue':
        changed.add('hw/scsi/mptsas.c')
    if advanced:
        changed.add('accel/tcg/cputlb.c')
    if variant in ('walk', 'boost'):
        changed.update(('target/i386/helper.c', 'target/i386/tcg/system/excp_helper.c'))
    return changed


if __name__ == '__main__':
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument('variant', choices=['base','fast','const','live','jump','both','epoch','prime',
                 'walk','boost','fetch','load','spin','queue','hint','sample','wide','pair','refill',
                 'frame','fusion','auto','rcpc','budget','blend','local','small','medium','large',
                 'thin','duo','solo','cadence','reserve','physical','pin','compact','roomy','hash',
                 'split','splitlto'])
    cli.add_argument('--profile',action='store_true')
    cli.add_argument('--apk',action='store_true')
    opt = cli.parse_args()
    if (opt.profile or opt.variant == 'sample') and opt.apk:
        cli.error('Use uninstrumented engines for packages')
    variant = opt.variant + ('-profile' if opt.profile else '')
    boot.out = boot.release/'tcg-lab'
    work = boot.out/variant
    boot.prepare(workspace=work)
    boot.compile_cores('arm64',here/'boot.profdata',work,
                       prepare_variant=lambda f: transform(f,opt.variant,opt.profile),
                       lab_lto=opt.variant in ('thin', 'splitlto'))
    for lib in (work/'arm64').glob('libqemu-system-*.so'):
        shutil.copyfile(lib,work/lib.name)
    if opt.apk:
        boot.package(variant)

