"""Android ARM64 x86 translator tiers. Only edit disposable build inputs."""
import re
import os
from pathlib import Path
import runpy
from simd import once

here = Path(__file__).resolve().parent

def stage_active_mmu(tlb):
    # c.dirty is set on every fill, including when a mapping only lives in
    # the victim table. Clearing the bit and flushing both tables are one
    # operation under tlb.c.lock. A page flush may leave a superfluous bit.
    once(tlb, '    tlb->c.dirty |= 1 << mmu_idx;', '')
    once(tlb, '    cpu->neg.tlb.c.dirty = all_dirty;', '')
    tlb = once(tlb, '    int flags = addr | full->slow_flags[MMU_DATA_STORE];', '''    if (addr == (uintptr_t)-1) {
        return;
    }
    int flags = addr | full->slow_flags[MMU_DATA_STORE];''')
    loop = '''    for (MMUIdxMap active = cpu->neg.tlb.c.dirty; active; active &= active - 1) {
        mmu_idx = ctz32(active);'''
    tlb = once(tlb, '''    qemu_spin_lock(&cpu->neg.tlb.c.lock);
    for (mmu_idx = 0; mmu_idx < NB_MMU_MODES; mmu_idx++) {
        CPUTLBDesc *desc = &cpu->neg.tlb.d[mmu_idx];''', '''    qemu_spin_lock(&cpu->neg.tlb.c.lock);
    /* The same lock protects every fill and full MMU flush. */
''' + loop + '''
        CPUTLBDesc *desc = &cpu->neg.tlb.d[mmu_idx];''')
    return once(tlb, '''    for (mmu_idx = 0; mmu_idx < NB_MMU_MODES; mmu_idx++) {
        tlb_set_dirty1_locked(tlb_entry(cpu, mmu_idx, addr), addr);
    }

    for (mmu_idx = 0; mmu_idx < NB_MMU_MODES; mmu_idx++) {
        int k;''', loop + '''
        int k;
        tlb_set_dirty1_locked(tlb_entry(cpu, mmu_idx, addr), addr);''')


def stage_fast_lookup(arm, x86):
    # Inline the exact QEMU policy, including debug, single-step and nochain.
    # A trace candidate must go through the normal lookup, which selects
    # its tier once. Common cache hits then need no out-of-line calls.
    common = (arm/'qemu/accel/tcg/cpu-exec-common.c').read_text('utf8')
    signature = 'uint32_t curr_cflags(CPUState *cpu)'
    start = common.index(signature)
    fn = common[start:common.index('\n}', start) + 2]
    anchor = 'const void *HELPER(lookup_tb_ptr)(CPUArchState *env)'
    x86 = once(x86, anchor, 'static inline ' + once(fn, signature,
               'uint32_t sn_current_flags(CPUState *cpu)') + '\n\n' + anchor)
    x86 = once(x86, '    state.cflags = curr_cflags(cpu);',
               '    state.cflags = sn_current_flags(cpu);')
    return once(x86, '        sn_select_trace(&state);',
                '        return sn_lookup_fallback(env);')

def stage_dispatch(arm, dest, tcg):
    # Use QEMU's absolute-PC mode. Chained same-page branches can omit
    # EIP stores. The existing TB hash includes the virtual PC in this mode.
    cpu = (arm/'qemu/target/i386/cpu.c').read_text('utf8')
    cpu = once(cpu, '''    /* Use pc-relative instructions in system-mode */
    tcg_cflags_set(cs, CF_PCREL);''', '''    /* Let developers compare the original mode on the same device. */
    if (g_getenv("SANAKA_PCREL")) {
        tcg_cflags_set(cs, CF_PCREL);
    }''')
    (dest/'tuned-cpu.c').write_text(cpu, encoding='utf8')
    # Without a guest access or helper there is no observer of can_do_io.
    # Do not change any block containing a plugin, icount or single step.
    translator = (arm/'qemu/accel/tcg/translator.c').read_text('utf8')
    begin = translator.index('    if (db->num_insns == 1) {\n        tcg_debug_assert(first_insn_start')
    end = translator.index('    /* May be used by disas_log', begin)
    original = translator[begin:end].strip('\n')
    guard = '''    bool sn_io = plugin_enabled || (cflags & (CF_USE_ICOUNT | CF_SINGLE_STEP));
    for (TCGOp *p = first_insn_start; !sn_io && p; p = QTAILQ_NEXT(p, link)) {
        sn_io = p->opc == INDEX_op_call || p->opc == INDEX_op_plugin_cb ||
                p->opc == INDEX_op_plugin_mem_cb ||
                (tcg_op_defs[p->opc].flags & TCG_OPF_CALL_CLOBBER);
    }
    if (sn_io) {
'''
    translator = once(translator, original, guard + '\n'.join('    '+line for line in original.splitlines()) + '\n    }')
    (dest/'tuned-translator.c').write_text(translator, encoding='utf8')
    # Match a load and its read barrier across STLR pairs. Both scans must
    # count exactly the same operations, including both halves of each pair.
    start = tcg.index('static const TCGOp *sn_next_memory_op(')
    end = tcg.index('static bool sn_load_pair(', start)
    tcg = once(tcg, tcg[start:end], (here/'load-order.c.inc').read_text('utf8')+'\n')
    for forward in ('true','false'):
        tcg = once(tcg, f'sn_next_memory_op(op, {forward})', f'sn_next_memory_op(s, op, {forward})')
    return tcg

def inline_mmx(arm, dest, x86):
    # Match helper_enter_mmx exactly. MMX moves do not alter the x87 tags
    # or the stack top after entry. Repeat the stores on the first insn of
    # every TB and after any intervening non-MMX instruction (including EMMS).
    decode = (arm/'qemu/target/i386/tcg/decode-new.c.inc').read_text('utf8')
    x86 = once(x86, '    DisasContextBase base;', '    DisasContextBase base;\n    int sn_mmx_insn;')
    x86 = once(x86, '#include "decode-new.c.inc"', '#include "sn-decode.c.inc"')
    decode = once(decode, '        gen_helper_enter_mmx(tcg_env);', '''        if (s->base.num_insns == 1 || s->sn_mmx_insn != s->base.num_insns - 1) {
            QEMU_BUILD_BUG_ON(sizeof(((CPUX86State *)0)->fpstt) != 4);
            QEMU_BUILD_BUG_ON(sizeof(((CPUX86State *)0)->fptags) != 8);
            tcg_gen_st_i32(tcg_constant_i32(0), tcg_env, offsetof(CPUX86State, fpstt));
            tcg_gen_st_i64(tcg_constant_i64(0), tcg_env, offsetof(CPUX86State, fptags));
        }
        s->sn_mmx_insn = !s->base.plugin_enabled && decode.e.gen == gen_MOVDQ
            ? s->base.num_insns : -1;''')
    # MOVQ loads have no third operand or ALU stage. Load straight into
    # the architectural MMX destination after all normal EA/exception checks.
    anchor = '''        gen_load(s, &decode, 1, s->T0);
        gen_load(s, &decode, 2, s->T1);
        decode.e.gen(s, &decode);'''
    decode = once(decode, anchor, '''        if (decode.e.gen == gen_MOVDQ && decode.op[2].has_ea &&
            decode.op[0].unit == X86_OP_MMX && decode.op[2].unit == X86_OP_MMX &&
            decode.op[0].ot == MO_64 && decode.op[2].ot == MO_64 &&
            !decode.op[0].has_ea && decode.op[1].unit == X86_OP_SKIP) {
            gen_ldq_env_A0(s, decode.op[0].offset);
        } else {
            gen_load(s, &decode, 1, s->T0);
            gen_load(s, &decode, 2, s->T1);
            decode.e.gen(s, &decode);
        }''')
    x86 = once(x86, '    dc->mem_index = cpu_mmu_index(cpu, false);',
               '    dc->sn_mmx_insn = -1;\n    dc->mem_index = cpu_mmu_index(cpu, false);')
    (dest/'sn-decode.c.inc').write_text(decode,encoding='utf8')
    emit = dest/'src/target/i386/tcg/emit.c.inc'
    code = once(emit.read_text('utf8'), '    gen_helper_emms(tcg_env);', '''    /* Empty all eight x87 tags without changing the stack top. */
    tcg_gen_st_i64(tcg_constant_i64(UINT64_C(0x0101010101010101)), tcg_env,
                   offsetof(CPUX86State, fptags));''')
    emit.write_text(code, encoding='utf8')
    return x86


def stage_cpu(arm, dest, variant):
    lab = runpy.run_path(str(here/'tcg-lab.py'))
    src = arm/'tcg/arm64/arm-src'
    tlb = (src/'accel/tcg/cputlb.c').read_text('utf8')
    # Retain QEMU's adaptive growth, allocation failure backoff and permission checks.
    tlb = once(tlb, '1 << CPU_TLB_DYN_DEFAULT_BITS;', '1 << 10;')
    tlb = once(tlb, 'window_len_ms = 100;', 'window_len_ms = 400;')
    tlb = once(tlb, 'MAX(ceil, 1 << CPU_TLB_DYN_MIN_BITS)', 'MAX(ceil, 1 << 9)')
    responsive = os.environ.get('SANAKA_RESPONSIVE_TCG', '0') == '1'
    if responsive:
        tlb = stage_active_mmu(tlb)
    sparse = os.environ.get('SANAKA_SPARSE_TLB', '0')
    if sparse in ('1', 'check'):
        from sparse_tlb import stage_sparse_tlb
        tlb = stage_sparse_tlb(tlb)
        if sparse == 'check':
            tlb = '#define SANAKA_CHECK_TLB 1\n' + tlb
    (dest/'tuned-tlb.c').write_text(tlb, encoding='utf8')
    if variant == 'tlb':
        return
    if variant not in ('combo', 'hot'):
        raise ValueError('Unknown SANAKA_CPU_LAB')
    tcg = (src/'tcg/tcg.c').read_text('utf8')
    anchor = '''    /* We must spill something.  */
    for (j = f; j < 2; j++) {
        TCGRegSet set = reg_ct[j];'''
    tcg = once(tcg, anchor, anchor + '''
        /* Avoid writing a dirty temporary when an equivalent clean register
         * is available within the same constraint/preference class. */
        if (!tcg_regset_single(set)) {
            for (i = 0; i < n; i++) {
                TCGReg r = order[i];
                TCGTemp *t = s->reg_to_temp[r];
                if (tcg_regset_test_reg(set, r) && t &&
                    (t->mem_coherent || temp_readonly(t))) {
                    tcg_reg_free(s, r, allocated_regs);
                    return r;
                }
            }
        }''')
    tcg = lab['relaxed_acquire'](tcg)
    if variant == 'hot':
        tcg = stage_dispatch(arm, dest, tcg)
    anchor = 'int tcg_gen_code(TCGContext *s, TranslationBlock *tb, uint64_t pc_start)'
    tcg = once(tcg, anchor, (here/'fuse-arm64.c.inc').read_text('utf8')+'\n'+anchor)
    anchor = '    num_insns = -1;\n    s->carry_live = false;'
    tcg = once(tcg, anchor, anchor+'\n    tcg_insn_unit *sn_prev = NULL;')
    anchor = '        TCGOpcode opc = op->opc;\n\n        switch (opc) {\n        case INDEX_op_extrl_i64_i32:'
    tcg = once(tcg, anchor, '''        tcg_insn_unit *sn_start = s->code_ptr;
'''+anchor)
    anchor = '        /* Test for (pending) buffer overflow.'
    tcg = once(tcg,anchor,'''        if ((opc == INDEX_op_shl || opc == INDEX_op_shr || opc == INDEX_op_sar ||
             opc == INDEX_op_mul || opc == INDEX_op_mov || opc == INDEX_op_add ||
             opc == INDEX_op_sub || opc == INDEX_op_extract ||
             opc == INDEX_op_xor || opc == INDEX_op_or || opc == INDEX_op_and) &&
            s->code_ptr == sn_start + 1) {
            if (sn_prev && sn_prev + 1 == sn_start && sn_pair(sn_prev)) {
                s->code_ptr--;
                sn_prev = NULL;
            } else sn_prev = sn_start;
        } else sn_prev = NULL;
'''+anchor)
    (dest/'tuned-tcg.c').write_text(tcg, encoding='utf8')
    x86 = (arm/'tcg/src/target/i386/tcg/translate.c').read_text('utf8')
    x86 = once(x86, '../../../../arm64/arm-src/accel/tcg/tb-hash.h', 'tb-hash.h')
    anchor = '''static CCPrepare gen_prepare_eflags_p(DisasContext *s, TCGv reg)
{'''
    x86 = once(x86, anchor, anchor + '''
    /* Fuse parity branches with the producer. Leave lazy flags available
     * to later instructions and the original helper for unusual producers. */
    switch (s->cc_op) {
    case CC_OP_LOGICB ... CC_OP_LOGICQ:
    case CC_OP_ADDB ... CC_OP_ADDQ:
    case CC_OP_SUBB ... CC_OP_SUBQ:
    case CC_OP_INCB ... CC_OP_INCQ:
    case CC_OP_DECB ... CC_OP_DECQ:
        reg = tcg_temp_new();
        tcg_gen_andi_tl(reg, cpu_cc_dst, 255);
        tcg_gen_ctpop_tl(reg, reg);
        return (CCPrepare){ .cond = TCG_COND_TSTEQ, .reg = reg, .imm = 1 };
    default:
        break;
    }''')
    (dest/'src/target/i386/tcg').mkdir(parents=True, exist_ok=True)
    lab['parallel_pause'](dest)
    x86 = once(x86, '#include "emit.c.inc"', '#include "src/target/i386/tcg/emit.c.inc"')
    if variant == 'hot':
        flags=(arm/'qemu/include/exec/translation-block.h').read_text('utf8')
        masks=re.findall(r'^#define\s+CF_\w+\s+(0x[\da-fA-F]+)',flags,re.M)
        if not masks or any(int(m,16)&0x00200000 for m in masks):
            raise ValueError('No free deep tier flag on this QEMU revision')
        body = (src/'accel/tcg/cpu-exec.c').read_text('utf8')
        # v90 is opt-in until startup and application regressions are resolved.
        general = os.environ.get('SANAKA_GENERAL_TCG', '0') == '1'
        plan = (here/'hot-plan.c.inc').read_text('utf8')
        if general:
            plan = '#define SN_DIRTY_PLAN 1\n' + plan
        body = once(body, '#include "sanaka-hot.c.inc"', plan)
        # Share the existing physical hint array and its full-flush lifetime.
        # Both probes validate MMU translation, physical page, flags and PC.
        anchor='static TranslationBlock *tb_htable_lookup(CPUState *cpu, TCGTBCPUState s)'
        body=once(body,anchor,'''static unsigned sn_second, sn_protected;
static __thread unsigned sn_alt_hits, sn_kept;
static void sn_remember(CPUJumpCache *jc, unsigned slot, TranslationBlock *tb)
{
    TranslationBlock *old=jc->physical[slot];
    if (old && old!=tb && !(tb_cflags(old)&CF_INVALID)) {
        TranslationBlock **alt=&jc->physical[slot ^ 8192];
        if ((tb_cflags(old)&CF_SANAKA_TRACE) && !(tb_cflags(tb)&CF_SANAKA_TRACE)) {
            if (!*alt || !(tb_cflags(*alt)&CF_SANAKA_TRACE) || (tb_cflags(*alt)&CF_INVALID)) *alt=tb;
            else jc->physical[slot]=tb; /* prevent permanent starvation */
            if (!(++sn_kept&1023)) qatomic_add(&sn_protected,1024);
            return;
        }
        if (!*alt || (tb_cflags(*alt)&CF_INVALID)) *alt=old;
    }
    jc->physical[slot]=tb;
}
'''+anchor)
        if responsive:
            # A physical hint never skips tb_lookup_cmp or the page walk.
            start = body.index('    TranslationBlock *old=jc->physical[slot];')
            end = body.index('\n    jc->physical[slot]=tb;', start)
            body = body[:start] + '''    TranslationBlock *old = jc->physical[slot];
    if (old && old != tb && !(tb_cflags(old) & CF_INVALID)) {
        jc->physical[slot ^ 8192] = old;
    }''' + body[end:]
            body = once(body, 'static __thread unsigned sn_alt_hits, sn_kept;',
                        'static __thread unsigned sn_alt_hits;')
        anchor='    h = tb_hash_func(phys_pc,'
        body=once(body,anchor,'''    tb=cpu->tb_jmp_cache->physical[slot ^ 8192];
    if (tb && tb_lookup_cmp(tb,&desc)) {
        if (!(++sn_alt_hits&1023)) qatomic_add(&sn_second,1024);
        return tb;
    }
'''+anchor)
        body=once(body,'        *hint = tb;', '        sn_remember(cpu->tb_jmp_cache,slot,tb);')
        body=once(body,'jc->physical[(pc ^ (pc >> 14) ^ (pc >> 28)) & 16383] = tb;',
                  'sn_remember(jc,(pc ^ (pc >> 14) ^ (pc >> 28)) & 16383,tb);')
        anchor='            cc->set_pc(cpu, last_tb->pc);\n        }'
        body=once(body,anchor,anchor+'''
        if (sn_enabled && itb != last_tb && !(tb_cflags(last_tb)&CF_INVALID)) {
            sn_chain_sample(cpu,last_tb);
        }''')
        anchor = '    ret = tcg_qemu_tb_exec(cpu_env(cpu), tb_ptr);'
        body = once(body, anchor, '    sn_running(cpu->cpu_index, 1);\n' + anchor +
                    '\n    sn_running(cpu->cpu_index, 0);')
        anchor = 'static void cpu_exec_longjmp_cleanup(CPUState *cpu)\n{'
        body = once(body, anchor, anchor + '\n    sn_running(cpu->cpu_index, 0);')
        anchor = '                tb = tb_gen_code(cpu, s);'
        body = once(body, anchor, '                sn_compiling(cpu->cpu_index);\n' + anchor)
        (dest/'tuned-exec.c').write_text(body, encoding='utf8')
        x86 = once(x86, 'static bool sn_use_traces;', '''static bool sn_use_traces;
void sn_select_trace(TCGTBCPUState *s);
void sn_candidate(uint64_t pc);
extern uint64_t sn_eligible[32768];
void sn_trace_join(void);''')
        x86 = once(x86, 'sn_use_traces || !QTAILQ_EMPTY', '!QTAILQ_EMPTY')
        anchor = '    state.cflags = curr_cflags(cpu);'
        x86 = once(x86, anchor, anchor + '''
    if (sn_use_traces && qatomic_read(&sn_eligible[(state.pc^(state.pc>>15))&32767])==state.pc+1)
        sn_select_trace(&state);''')
        if general:
            x86 = stage_fast_lookup(arm, x86)
        emit = dest/'src/target/i386/tcg/emit.c.inc'
        code = once(emit.read_text('utf8'), 'CF_SANAKA_TRACE) && CODE64(s) && s->jmp_opt',
                    '''CF_SANAKA_TRACE) && !s->base.plugin_enabled && s->jmp_opt &&
        (CODE64(s) || (CODE32(s) && s->cs_base == 0 && s->dflag == MO_32 &&
                       s->pc < UINT32_MAX - 32))''')
        anchor='static void gen_JMP(DisasContext *s, X86DecodedInsn *decode)\n{'
        code=once(code,anchor,anchor+'''
    if (sn_use_traces && s->jmp_opt && !s->base.plugin_enabled &&
        (decode->b==0xeb || decode->b==0xe9) && (uint64_t)decode->immediate<=96 &&
        translator_is_same_page(&s->base, s->pc+decode->immediate)) {
        sn_candidate(s->base.pc_first);
    }''')
        code = once(code, '        s->pc += decode->immediate;',
                    '        sn_trace_join();\n        s->pc += decode->immediate;')
        code = once(code, '(uint64_t)decode->immediate <= 32 &&',
                    '(uint64_t)decode->immediate <= ((tb_cflags(s->base.tb) & 0x00200000u) ? 96 : 32) &&')
        code = once(code, 's->pc < UINT32_MAX - 32', 's->pc < UINT32_MAX - 96')
        emit.write_text(code, encoding='utf8')
        stats = (arm/'qemu/accel/tcg/tcg-stats.c').read_text('utf8')
        anchor = '    nb_tbs = tst.nb_tbs;'
        stats = once(stats, anchor, anchor + '\n    extern void sn_heat_stats(GString *);\n    sn_heat_stats(buf);')
        (dest/'tuned-stats.c').write_text(stats, encoding='utf8')
    (dest/'tuned-x86.c').write_text(inline_mmx(arm,dest,x86), encoding='utf8')
