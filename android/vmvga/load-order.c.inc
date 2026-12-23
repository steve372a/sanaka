/* SPDX-License-Identifier: LGPL-2.1-or-later */
/* Pair an acquire with the next read barrier across release stores only.
 * Walk the same list and count the same number of operations in each
 * direction. Never cross a helper, label, plugin, 128-bit access or branch. */
static const TCGOp *sn_next_memory_op(TCGContext *s, const TCGOp *op, bool forward)
{
    for (unsigned i = 0; i < 40; ++i) {
        op = forward ? QTAILQ_NEXT(op, link) : QTAILQ_PREV(op, link);
        if (!op || op->opc == INDEX_op_set_label) return NULL;
        if (forward && op->opc == INDEX_op_mb &&
            sanaka_release_pair(s, op, QTAILQ_NEXT(op, link))) {
            op = QTAILQ_NEXT(op, link);
            ++i;
            continue;
        }
        if (!forward && op->opc == INDEX_op_qemu_st &&
            sanaka_release_pair(s, QTAILQ_PREV(op, link), op)) {
            op = QTAILQ_PREV(op, link);
            ++i;
            continue;
        }
        if (op->opc == INDEX_op_mb || op->opc == INDEX_op_plugin_cb ||
            op->opc == INDEX_op_plugin_mem_cb || op->opc == INDEX_op_call ||
            (tcg_op_defs[op->opc].flags & (TCG_OPF_BB_END | TCG_OPF_CALL_CLOBBER |
                                           TCG_OPF_SIDE_EFFECTS | TCG_OPF_BB_EXIT))) {
            return op;
        }
    }
    return NULL;
}

