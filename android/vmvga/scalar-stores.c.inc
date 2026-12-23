/* SPDX-License-Identifier: LGPL-2.1-or-later */
/* Optimizer forwarding has run. Remove overwritten low lanes only within
 * straight-line, non-faulting code. Keep all instruction start markers. */
extern unsigned sn_xmm_base(void);
extern bool sn_status_range(void *func, intptr_t *first, intptr_t *last);
static void sn_prune_xmm_stores(TCGContext *s)
{
    TCGOp *op, *next;
    unsigned base = sn_xmm_base();
    unsigned overwritten = 0;
    QTAILQ_FOREACH_REVERSE_SAFE(op, &s->ops, link, next) {
        switch (op->opc) {
        case INDEX_op_insn_start:
        case INDEX_op_mov:
        case INDEX_op_extrl_i64_i32:
        case INDEX_op_extu_i32_i64:
            continue;
        case INDEX_op_call: {
            intptr_t first, last;
            if (overwritten && tcg_call_func(op) == tcg_call_info(op)->func &&
                sn_status_range(tcg_call_func(op), &first, &last)) {
                continue;
            }
            break;
        }
        case INDEX_op_st:
        case INDEX_op_ld: {
            TCGTemp *env = arg_temp(op->args[1]);
            if (env->kind != TEMP_FIXED || env->reg != TCG_AREG0) {
                break;
            }
            tcg_target_ulong off = op->args[2] - base;
            if (off < 16 * 64 && !(off & 63) && TCGOP_TYPE(op) == TCG_TYPE_I32) {
                unsigned bit = 1u << (off >> 6);
                if (op->opc == INDEX_op_ld) {
                    overwritten &= ~bit;
                } else if (overwritten & bit) {
                    tcg_op_remove(s, op);
                } else {
                    overwritten |= bit;
                }
                continue;
            }
            if (op->opc == INDEX_op_st) {
                continue;
            }
            break;
        }
        default:
            break;
        }
        overwritten = 0;
    }
}
