/* SPDX-License-Identifier: LGPL-2.1-or-later */
/* Floor(log2(abs(x))) for nonzero results. Zero is always possible. */
typedef struct SnRange {
    int8_t lo, hi;
    bool valid;
} SnRange;
typedef struct SnSlow {
    SnRange regs[32];
    struct SnSlow *next;
    tcg_insn_unit *fail[3];
    const tcg_insn_unit *cont;
    const TCGHelperInfo *info;
    unsigned saved, n, vsaved;
    TCGReg x, y, dst;
    bool fp_result, chain_allowed;
} SnSlow;
/* Only the scalar helpers below qualify. They take no stack arguments and
 * never cause guest exceptions. Save SIMD and GP live values in disjoint
 * slots of the reserved call area. On fallback S31 gets the actual result
 * and W28 becomes nonzero to invalidate all derived range proofs. */
static int sn_cold(TCGContext *s, SnSlow *slow)
{
    QEMU_BUILD_BUG_ON(TCG_STATIC_CALL_ARGS_SIZE < 128);
    for (; slow; slow = slow->next) {
        for (unsigned j = 0; j < slow->n; j++)
            if (!reloc_pc19(slow->fail[j], tcg_splitwx_to_rx(s->code_ptr)))
                return -2;
        {
            unsigned off = 0;
            for (int r = 0; r < 30; r++)
                if (slow->vsaved & (1u << r)) {
                    tcg_out_st(s, TCG_TYPE_V128, TCG_REG_V0 + r, TCG_REG_CALL_STACK, off);
                    off += 16;
                }
            for (int r = 0; r < 16; r++)
                if (slow->saved & (1u << r)) {
                    tcg_out_st(s, TCG_TYPE_I64, r, TCG_REG_CALL_STACK, off);
                    off += 8;
                }
            g_assert(off <= TCG_STATIC_CALL_ARGS_SIZE);
        }
        tcg_out_mov(s, TCG_TYPE_I32, TCG_REG_X17, slow->x);
        if (slow->info->nr_in == 3)
            tcg_out_mov(s, TCG_TYPE_I32, TCG_REG_X2, slow->y);
        tcg_out_mov(s, TCG_TYPE_I32, TCG_REG_X1, TCG_REG_X17);
        tcg_out_mov(s, TCG_TYPE_PTR, TCG_REG_X0, TCG_AREG0);
        tcg_out_call(s, slow->info->func, slow->info);
        tcg_out_mov(s, TCG_TYPE_I32, slow->dst, TCG_REG_X0);
        if (slow->fp_result) {
            tcg_out32(s, 0x1e27001f);
            tcg_out32(s, 0x5280003cu);
        }
        {
            unsigned off = 0;
            for (int r = 0; r < 30; r++)
                if (slow->vsaved & (1u << r)) {
                    tcg_out_ld(s, TCG_TYPE_V128, TCG_REG_V0 + r, TCG_REG_CALL_STACK, off);
                    off += 16;
                }
            for (int r = 0; r < 16; r++)
                if (slow->saved & (1u << r)) {
                    tcg_out_ld(s, TCG_TYPE_I64, r, TCG_REG_CALL_STACK, off);
                    off += 8;
                }
            g_assert(off <= TCG_STATIC_CALL_ARGS_SIZE);
        }
        tcg_out_goto(s, slow->cont);
        if (unlikely((void *)s->code_ptr > s->code_gen_highwater))
            return -1;
        if (unlikely(tcg_current_code_size(s) > UINT16_MAX))
            return -2;
    }
    return 0;
}

static bool sn_out_direct(TCGContext *s, TCGOp *op, SnSlow **pending, bool *mode)
{
    const TCGHelperInfo *info = tcg_call_info(op);
    const TCGLifeData arg_life = op->life;
    if (!sn_scalar_jit || !info->name || strncmp(info->name, "sn_", 3) ||
        info->func != tcg_call_func(op) || info->nr_out != 1 ||
        info->out_kind != TCG_CALL_RET_NORMAL ||
        (info->flags & TCG_CALL_NO_RWG) != TCG_CALL_NO_RWG)
        return false;
    unsigned offset = sn_sse_status_word();
    QEMU_BUILD_BUG_ON(TCG_AREG0 != TCG_REG_X19 || TCG_REG_TMP0 != TCG_REG_X16 ||
                      TCG_REG_TMP1 != TCG_REG_X17 || TCG_TARGET_CALL_STACK_OFFSET ||
                      TCG_REG_V0 != 32 || TCG_TARGET_NB_REGS != 64);
    if (offset > 16380 || (offset & 3))
        return false;
    const char *name = info->name + 3;
    bool trunc = !strcmp(name, "truncss"), cvt = !strcmp(name, "dq2ss");
    bool cmp = !strcmp(name, "comiss");
    uint32_t inst = !strcmp(name, "mulss")   ? 0x1e3e0bff
                    : !strcmp(name, "addss") ? 0x1e3e2bff
                    : !strcmp(name, "subss") ? 0x1e3e3bff
                    : !strcmp(name, "divss") ? 0x1e3e1bff
                                             : 0;
    if ((!trunc && !cvt && !inst && !cmp) || TCGOP_CALLO(op) != 1 ||
        TCGOP_CALLI(op) != ((inst || cmp) ? 3 : 2) || info->nr_in != TCGOP_CALLI(op))
        return false;
    TCGTemp *out = arg_temp(op->args[0]), *env = arg_temp(op->args[1]);
    if (env->kind != TEMP_FIXED || env->reg != TCG_AREG0 || out->type != TCG_TYPE_I32 ||
        temp_readonly(out))
        return false;
    unsigned livev = 0, slots = 2;
    for (int i = TCG_REG_V0; i < TCG_TARGET_NB_REGS; i++)
        if (s->reg_to_temp[i]) {
            if (i >= TCG_REG_V30)
                return false;
            livev |= 1u << (i - TCG_REG_V0);
            slots += 2;
        }
    if (livev) {
        for (int i = 0; i < 16; i++)
            slots += !!s->reg_to_temp[i];
        if (slots > 16)
            return false;
    }
    TCGRegSet used = s->reserved_regs;
    TCGReg input[2] = {0};
    for (int i = 2; i <= info->nr_in; i++) {
        TCGTemp *t = arg_temp(op->args[i]);
        if (t->type != TCG_TYPE_I32 ||
            (t->val_type == TEMP_VAL_REG && t->reg >= TCG_REG_V0))
            return false;
    }
    for (int i = 2; i <= info->nr_in; i++) {
        TCGTemp *t = arg_temp(op->args[i]);
        temp_load(s, t, tcg_target_available_regs[TCG_TYPE_I32], used, 0);
        input[i - 2] = t->reg;
        tcg_regset_set_reg(used, t->reg);
    }
    for (int i = 2; i <= info->nr_in; i++)
        if (IS_DEAD_ARG(i))
            temp_dead(s, arg_temp(op->args[i]));
    TCGReg dst = tcg_reg_alloc(s, tcg_target_available_regs[TCG_TYPE_I32], used, 0, false);
    set_temp_val_reg(s, out, dst);
    out->mem_coherent = 0;
    tcg_insn_unit *fail[3];
    unsigned n = 0;
    /* Preserve S31 only across a short, straight run of integer moves and
     * env loads/stores. Never reuse it if the matching GPR was clobbered. */
    bool chain = false;
    if (*pending && (*pending)->chain_allowed &&
        ((*pending)->dst == input[0] || ((inst || cmp) && (*pending)->dst == input[1]))) {
        const uint32_t *at = tcg_splitwx_to_rw((*pending)->cont);
        if (s->code_ptr >= at && s->code_ptr - at <= 14) {
            chain = true;
            for (; at < s->code_ptr; at++) {
                uint32_t cmd = *at;
                if ((cmd & 0xffc003e0u) == 0xb9000260u ||
                    (cmd & 0xffc003e0u) == 0xf9000260u)
                    continue;
                if ((cmd & 31) == (*pending)->dst || ((cmd & 0xffc003e0u) != 0xb9400260u &&
                                                      (cmd & 0xffe0ffe0u) != 0x2a0003e0u)) {
                    chain = false;
                    break;
                }
            }
        }
    }
    /* Separate range facts from S31 forwarding. Loads invalidate their
     * destination. Unknown host instructions discard every fact. Labels,
     * plugins and ordinary calls clear the chain in tcg_gen_code. */
    SnRange ranges[32] = {0};
    if (*mode && *pending && (*pending)->chain_allowed) {
        const uint32_t *at = tcg_splitwx_to_rw((*pending)->cont);
        if (at <= s->code_ptr && s->code_ptr - at <= 28) {
            memcpy(ranges, (*pending)->regs, sizeof(ranges));
            for (; at < s->code_ptr; at++) {
                uint32_t cmd = *at, m = cmd & 0xffc003e0u;
                if (m == 0xb9000260u || m == 0xf9000260u || m == 0x3d800260u ||
                    m == 0x3dc00260u)
                    continue;
                if (m == 0xb9400260u || m == 0xf9400260u) {
                    ranges[cmd & 31].valid = false;
                    continue;
                }
                if ((cmd & 0xffe0ffe0u) == 0x2a0003e0u) {
                    ranges[cmd & 31] = ranges[(cmd >> 16) & 31];
                    continue;
                }
                memset(ranges, 0, sizeof(ranges));
                break;
            }
        }
    }
    SnRange result = {0};
    bool swap = chain && (*pending)->dst != input[0];
    bool same = (cmp || inst) && input[0] == input[1];
    uint32_t fields = (same || swap ? 31u : 30u) << 16 | (swap ? 30u : 31u) << 5;
    if (cmp) {
        for (unsigned j = 0; j < 2; j++) {
            tcg_out32(s, 0x12007810 | (input[j] << 5));
            tcg_out32(s, 0x51600210);
            tcg_out32(s, 0x3160021f);
            fail[n++] = s->code_ptr;
            tcg_out32(s, 0x54000008);
        }
        if (!chain)
            tcg_out32(s, 0x1e27001f | (input[0] << 5));
        if (!same)
            tcg_out32(s, 0x1e27001e | (input[swap ? 0 : 1] << 5));
        tcg_out32(s, 0x1e202000 | fields);
        fail[n++] = s->code_ptr;
        tcg_out32(s, 0x54000006);
        tcg_out32(s, 0x1a9f17f0);
        tcg_out32(s, 0x531a6610);
        tcg_out32(s, 0x1a9f5600 | dst);
    } else {
        /* W28 is zero only for nearest-even with the inexact bit already set. */
        if (!*mode) {
            tcg_out32(s, 0xb940027c | (offset << 8));
            tcg_out32(s, 0x521c039c);
            tcg_out32(s, 0x121c3b9c);
            tcg_out32(s, 0x1210539c);
            *mode = true;
        }
        if (!inst) {
            fail[n++] = s->code_ptr;
            tcg_out32(s, 0x3500001c);
        }
        if (inst) {
            bool div = inst == 0x1e3e1bff, mul = inst == 0x1e3e0bff;
            /* Admit signed zeros (except for division) or exponents 96..159.
             * The checks use (bits << 1) - 0x60000000 < 0x40000000. Keep the
             * original operands and round each operation separately. Normal
             * products stay in [-124,125]. Subtraction can cancel at most 23
             * bits below the smaller exponent. Recheck before under/overflow. */
            unsigned checks = 0;
            for (unsigned j = 0; j < (same ? 1 : 2); j++) {
                SnRange *r = &ranges[input[j]];
                if (div || !r->valid || r->lo < (mul ? -62 : -97) ||
                    r->hi > (mul ? 62 : 124)) {
                    checks |= 1u << j;
                    *r = (SnRange){-31, 32, true};
                }
            }
            SnRange a = ranges[input[0]], b = ranges[input[1]];
            if (div)
                result = (SnRange){-64, 64, true};
            else if (mul)
                result = (SnRange){a.lo + b.lo, a.hi + b.hi + 1, true};
            else
                result = (SnRange){MIN(a.lo, b.lo) - 23, MAX(a.hi, b.hi) + 1, true};
            if (checks) {
                TCGReg first = input[checks == 2];
                tcg_out32(s, 0x52b40011);
                if (!div)
                    tcg_out32(s, 0x6b0007ffu | (first << 16));
                tcg_out32(s, 0x0b000630 | (first << 16));
                if (!div)
                    tcg_out32(s, 0x1a9f1210u);
                if (checks == 3) {
                    if (!div)
                        tcg_out32(s, 0x6b0007ffu | (input[1] << 16));
                    tcg_out32(s, 0x0b000631 | (input[1] << 16));
                    if (!div)
                        tcg_out32(s, 0x1a9f1231u);
                    tcg_out32(s, 0x2a110210);
                }
                tcg_out32(s, 0x2a507b90);
                fail[n++] = s->code_ptr;
                tcg_out32(s, 0x35000010);
            } else {
                fail[n++] = s->code_ptr;
                tcg_out32(s, 0x3500001c);
            }
            if (!chain)
                tcg_out32(s, 0x1e27001f | (input[0] << 5));
            if (!same)
                tcg_out32(s, 0x1e27001e | (input[swap ? 0 : 1] << 5));
            tcg_out32(s, (inst & ~0x1f03e0u) | fields);
        } else if (trunc) {
            tcg_out32(s, 0x6b0007ffu | (input[0] << 16));
            tcg_out32(s, 0x53177810 | (input[0] << 5));
            tcg_out32(s, 0x51000610);
            tcg_out32(s, 0x1a9f1210u);
            tcg_out32(s, 0x7102721f);
            fail[n++] = s->code_ptr;
            tcg_out32(s, 0x54000008);
            if (!chain)
                tcg_out32(s, 0x1e27001f | (input[0] << 5));
        } else
            tcg_out32(s, 0x1e22001f | (input[0] << 5));
        tcg_out32(s, (trunc ? 0x1e3803e0 : 0x1e2603e0) | dst);
    }
    SnSlow *cold = tcg_malloc(sizeof(*cold));
    cold->next = *pending;
    *pending = cold;
    cold->n = n;
    memcpy(cold->fail, fail, n * sizeof(*fail));
    cold->cont = tcg_splitwx_to_rx(s->code_ptr);
    cold->info = info;
    cold->chain_allowed = cold->fp_result = inst || cvt;

    if (cvt)
        result = (SnRange){0, 31, true};
    ranges[dst] = result;
    memcpy(cold->regs, ranges, sizeof(ranges));

    cold->saved = 0;
    cold->dst = dst;
    cold->vsaved = livev;
    cold->x = input[0];
    cold->y = input[1];
    for (int r = 0; r < 16; r++)
        if (r != dst && s->reg_to_temp[r])
            cold->saved |= 1u << r;
    if (NEED_SYNC_ARG(0))
        temp_sync(s, out, s->reserved_regs, 0, IS_DEAD_ARG(0));
    else if (IS_DEAD_ARG(0))
        temp_dead(s, out);
    return true;
}
