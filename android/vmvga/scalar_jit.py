"""Stage the x86 scalar SSE frontend and AArch64 emitter in disposable QEMU sources."""
from pathlib import Path
from simd import once

HERE = Path(__file__).resolve().parent


def install_scalar_jit(dest):
    def edit(file, match, replacement):
        path = dest / file
        path.write_text(once(path.read_text('utf8'), match, replacement), 'utf8')

    edit('tuned-x86.c', '    int sn_mmx_insn;', '''    int sn_mmx_insn, sn_known_at;
    uint32_t sn_zero_high;
    bool sn_forward_rhs;''')
    edit('tuned-x86.c', '    dc->sn_mmx_insn = -1;', '''    dc->sn_mmx_insn = -1;
    dc->sn_known_at = -2;
    dc->sn_zero_high = 0;
    dc->sn_forward_rhs = false;''')
    emit = 'src/target/i386/tcg/emit.c.inc'
    anchor = 'static int vector_elem_offset(X86DecodedOp *op, MemOp ot, int n)'
    edit(emit, anchor, '''/* A memory operand has already performed its normal guest access. */
static void sn_rhs(DisasContext *s, X86DecodedInsn *decode, TCGv_i32 out)
{
    if (s->sn_forward_rhs) {
        tcg_gen_trunc_tl_i32(out, s->T1);
    } else {
        tcg_gen_ld_i32(out, tcg_env, vector_reg_offset(&decode->op[2]));
    }
}

static void sn_write_low(DisasContext *s, X86DecodedInsn *decode, TCGv_i32 low)
{
    int dst = vector_reg_offset(&decode->op[0]);
    unsigned bit = 1u << decode->op[0].n;
    tcg_gen_st_i32(low, tcg_env, dst);
    if (!(s->sn_zero_high & bit)) {
        tcg_gen_st_i32(tcg_constant_i32(0), tcg_env, dst + 4);
        tcg_gen_st_i64(tcg_constant_i64(0), tcg_env, dst + 8);
        s->sn_zero_high |= bit;
    }
}

''' + anchor)
    anchor = 'static void gen_MOVD_to(DisasContext *s, X86DecodedInsn *decode)\n{'
    edit(emit, anchor, anchor + '''
    if (decode->op[0].unit == X86_OP_SSE && vector_len(s, decode) == 16 &&
        decode->op[2].ot == MO_32 && !(s->prefix & PREFIX_VEX)) {
        TCGv_i32 low = tcg_temp_new_i32();
        tcg_gen_trunc_tl_i32(low, s->T1);
        sn_write_low(s, decode, low);
        return;
    }''')
    anchor = 'static void gen_MOVDQ(DisasContext *s, X86DecodedInsn *decode)\n{'
    edit(emit, anchor, anchor + '''
    if (decode->op[0].unit == X86_OP_SSE && !decode->op[0].has_ea &&
        !decode->op[2].has_ea && !(s->prefix & PREFIX_VEX) && vector_len(s, decode) == 16) {
        if (s->sn_zero_high & (1u << decode->op[2].n)) {
            TCGv_i32 low = tcg_temp_new_i32();
            tcg_gen_ld_i32(low, tcg_env, vector_reg_offset(&decode->op[2]));
            sn_write_low(s, decode, low);
            return;
        }
        s->sn_zero_high &= ~(1u << decode->op[0].n);
    }''')
    edit(emit, 'UNARY_INT_SSE(VCVTDQ2PS, cvtdq2ps)', '''static void gen_VCVTDQ2PS(DisasContext *s, X86DecodedInsn *decode)
{
    int dst = vector_reg_offset(&decode->op[0]);
    unsigned bit = 1u << decode->op[0].n;
    if (!s->vex_l && !decode->op[2].has_ea && (s->sn_zero_high & bit) &&
        vector_reg_offset(&decode->op[2]) == dst) {
        TCGv_i32 low = tcg_temp_new_i32();
        tcg_gen_ld_i32(low, tcg_env, dst);
        gen_helper_sn_dq2ss(low, tcg_env, low);
        tcg_gen_st_i32(low, tcg_env, dst);
        return;
    }
    s->sn_zero_high &= ~bit;
    gen_unary_int_sse(s, decode, gen_helper_cvtdq2ps_xmm, gen_helper_cvtdq2ps_ymm);
}''')
    anchor = '        if (decode.e.gen == gen_MOVDQ && decode.op[2].has_ea &&'
    edit('sn-decode.c.inc', anchor, '''        /* Keep zero-high facts only through a contiguous sequence of known
         * register effects. Do not carry them past plugins, VEX or other opcodes. */
        bool scalar_math = (s->prefix & PREFIX_REPZ) &&
            (decode.e.gen == gen_VADD || decode.e.gen == gen_VSUB ||
             decode.e.gen == gen_VMUL || decode.e.gen == gen_VDIV);
        if (s->sn_known_at != s->base.num_insns - 1) {
            s->sn_zero_high = 0;
        }
        if (!s->base.plugin_enabled && !(s->prefix & PREFIX_VEX) &&
            (decode.e.gen == gen_MOVD_to || decode.e.gen == gen_VMOVSS_ld ||
             decode.e.gen == gen_VMOVSS_st || decode.e.gen == gen_VCVTTSx2SI ||
             decode.e.gen == gen_VCOMI || decode.e.gen == gen_VCVTDQ2PS ||
             decode.e.gen == gen_MOVDQ || scalar_math)) {
            s->sn_known_at = s->base.num_insns;
            if (decode.op[0].unit == X86_OP_SSE && !decode.op[0].has_ea &&
                ((decode.e.gen == gen_MOVD_to && decode.op[2].ot != MO_32) ||
                 (decode.e.gen == gen_MOVDQ && decode.op[2].has_ea))) {
                s->sn_zero_high &= ~(1u << decode.op[0].n);
            }
        } else {
            s->sn_zero_high = 0;
        }
''' + anchor)
    key = '''            gen_ldq_env_A0(s, decode.op[0].offset);
        } else {
            gen_load(s, &decode, 1, s->T0);
            gen_load(s, &decode, 2, s->T1);
            decode.e.gen(s, &decode);'''
    edit('sn-decode.c.inc', key, '''            gen_ldq_env_A0(s, decode.op[0].offset);
        } else if (decode.e.gen == gen_MOVDQ && decode.op[2].has_ea &&
                   !decode.op[0].has_ea && decode.op[0].unit == X86_OP_SSE &&
                   decode.op[2].unit == X86_OP_SSE && decode.op[1].unit == X86_OP_SKIP &&
                   decode.op[0].ot == MO_128 && decode.op[2].ot == MO_128 &&
                   !(s->prefix & PREFIX_VEX) && !s->base.plugin_enabled) {
            gen_ldo_env_A0(s, decode.op[0].offset, sse_needs_alignment(s, &decode, MO_128));
        } else {
            gen_load(s, &decode, 1, s->T0);
            s->sn_forward_rhs = decode.op[2].unit == X86_OP_SSE && decode.op[2].has_ea &&
                decode.op[2].ot == MO_32 && !(s->prefix & PREFIX_VEX) &&
                ((decode.e.gen == gen_VCOMI && !(s->prefix & PREFIX_DATA)) ||
                 (scalar_math && decode.op[0].unit == X86_OP_SSE &&
                  decode.op[1].unit == X86_OP_SSE && decode.op[0].n == decode.op[1].n));
            if (s->sn_forward_rhs) {
                compute_xmm_offset(&decode.op[2]);
                gen_op_ld_v(s, MO_32, s->T1, s->A0);
            } else {
                gen_load(s, &decode, 2, s->T1);
            }
            decode.e.gen(s, &decode);
            s->sn_forward_rhs = false;''')
    install_backend(dest, edit)


def install_backend(dest, edit):
    # Obtain both the offset and layout from the matching guest target.
    with (dest / 'fpu_helper.c').open('a', encoding='utf8') as f:
        f.write('''
bool sn_status_range(void *func, intptr_t *first, intptr_t *last);
bool sn_status_range(void *func, intptr_t *first, intptr_t *last)
{
    if (func != helper_sn_mulss && func != helper_sn_addss &&
        func != helper_sn_subss && func != helper_sn_divss &&
        func != helper_sn_comiss && func != helper_sn_truncss &&
        func != helper_sn_dq2ss) {
        return false;
    }
    *first = offsetof(CPUX86State, sse_status);
    *last = *first + sizeof(((CPUX86State *)0)->sse_status) - 1;
    return true;
}

unsigned sn_sse_status_word(void);
unsigned sn_sse_status_word(void)
{
#if defined(__aarch64__) && !HOST_BIG_ENDIAN && !defined(__FAST_MATH__) && !defined(SANAKA_SCALAR)
    float_status status = {0};
    uint32_t bits;
    status.float_exception_flags = float_flag_inexact;
    status.float_rounding_mode = float_round_nearest_even;
    memcpy(&bits, &status, 4);
    if (bits == 16) {
        status.float_rounding_mode = 7;
        memcpy(&bits, &status, 4);
        if (bits == 0x70010) {
            return offsetof(CPUX86State, sse_status);
        }
    }
#endif
    return ~0u;
}
''')
    tcg = 'tuned-tcg.c'
    key = 'static TCGRegSet tcg_target_call_clobber_regs;'
    edit(tcg, key, key + '\nstatic bool sn_scalar_jit;\nextern unsigned sn_sse_status_word(void);')
    key = '    tcg_target_init(s);'
    edit(tcg, key, key + '''
    sn_scalar_jit = tcg_use_softmmu && sn_sse_status_word() <= 16380 &&
                    !tcg_regset_test_reg(s->reserved_regs, TCG_REG_X28) &&
                    !g_getenv("SANAKA_NO_SCALAR_JIT");
    if (sn_scalar_jit) {
        tcg_regset_set_reg(s->reserved_regs, TCG_REG_X28);
    }''')
    key = 'static void tcg_reg_alloc_call(TCGContext *s, TCGOp *op)'
    edit(tcg, key, (HERE / 'scalar-arm64.c.inc').read_text('utf8') + '\n' + key)
    key = '    tcg_insn_unit *sn_prev = NULL;'
    edit(tcg, key, '    bool sn_mode_valid = false;\n    SnSlow *sn_pending = NULL;\n' + key)
    key = '        tcg_insn_unit *sn_start = s->code_ptr;'
    edit(tcg, key, key + '''
        if (op->opc == INDEX_op_set_label || op->opc == INDEX_op_plugin_cb ||
            op->opc == INDEX_op_plugin_mem_cb ||
            (tcg_op_defs[op->opc].flags & (TCG_OPF_BB_END | TCG_OPF_BB_EXIT))) {
            sn_mode_valid = false;
            if (sn_pending) sn_pending->chain_allowed = false;
        }''')
    edit(tcg, '            tcg_reg_alloc_call(s, op);', '''            if (!sn_out_direct(s, op, &sn_pending, &sn_mode_valid)) {
                sn_mode_valid = false;
                if (sn_pending) sn_pending->chain_allowed = false;
                tcg_reg_alloc_call(s, op);
            }''')
    key = '    i = tcg_out_ldst_finalize(s);'
    edit(tcg, key, '''    i = sn_cold(s, sn_pending);
    if (i < 0) {
        return i;
    }
''' + key)


def stage_optimizer(qemu, dest):
    # Preserve value forwarding for non-overlapping env fields. All calls
    # remain side-effecting and the original memory barrier rules still apply.
    source = (qemu / 'tcg/optimize.c').read_text('utf8')
    key = '        remove_mem_copy_all(ctx);\n    }\n\n    /* Reset temp data for outputs. */'
    source = once(source, key, '''        intptr_t start, end;
        extern bool sn_status_range(void *func, intptr_t *first, intptr_t *last);
        if ((flags & TCG_CALL_NO_RWG) == TCG_CALL_NO_RWG &&
            tcg_call_func(op) == tcg_call_info(op)->func &&
            sn_status_range(tcg_call_func(op), &start, &end)) {
            remove_mem_copy_in(ctx, start, end);
        } else {
            remove_mem_copy_all(ctx);
        }
    }

    /* Reset temp data for outputs. */''')
    (dest / 'scalar-opt.c').write_text(source, 'utf8')
