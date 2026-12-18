/* SPDX-License-Identifier: LGPL-2.1-or-later
 * In x86 TSO the required order between adjacent guest loads can be
 * implemented with an acquire on the first load. Never cross a helper,
 * label, branch, store, plugin callback or another memory barrier. */
static const TCGOp *sn_next_memory_op(const TCGOp *op, bool forward)
{
    for (unsigned i = 0; i < 16; ++i) {
        op = forward ? QTAILQ_NEXT(op, link) : QTAILQ_PREV(op, link);
        if (!op || op->opc == INDEX_op_mb || op->opc == INDEX_op_plugin_cb ||
            op->opc == INDEX_op_plugin_mem_cb ||
            (tcg_op_defs[op->opc].flags & (TCG_OPF_BB_END | TCG_OPF_CALL_CLOBBER |
                                           TCG_OPF_SIDE_EFFECTS | TCG_OPF_BB_EXIT))) {
            return op;
        }
    }
    return NULL;
}

static bool sn_load_pair(TCGContext *s, const TCGOp *ld, const TCGOp *mb)
{
    return tcg_use_softmmu && s->guest_mo == (TCG_MO_ALL & ~TCG_MO_ST_LD) &&
           ld && ld->opc == INDEX_op_qemu_ld &&
           (get_memop(ld->args[2]) & (MO_BSWAP | MO_SIZE)) <= MO_64 &&
           mb && mb->opc == INDEX_op_mb &&
           mb->args[0] == (TCG_BAR_SC | TCG_MO_LD_LD);
}

static void sn_ldar(TCGContext *s, TCGType type, TCGReg data, TCGReg addr, MemOpIdx oi)
{
    HostAddress h;
    MemOp op = get_memop(oi);
    unsigned size = op & MO_SIZE;
    if (memop_alignment_bits(op) < size) {
        op = (op & ~(MO_AMASK | MO_ALIGN_TLB_ONLY)) | MO_ALIGN;
    }
    TCGLabelQemuLdst *l = prepare_host_addr(s, &h, addr,
                                            make_memop_idx(op, get_mmuidx(oi)), true);
    if (h.index_ext == TCG_TYPE_I32) {
        tcg_out_insn(s, addsub_ext, ADD, TCG_TYPE_I64, TCG_REG_TMP2,
                     h.base, h.index, MO_32, 0);
    } else {
        tcg_out_insn(s, addsub_shift, ADD, 1, TCG_REG_TMP2, h.base, h.index);
    }
    /* LDAR{B,H,W,X} Rt, [X30]. LDAR zero-extends its result. */
    tcg_out32(s, 0x08dffc00u | (size << 30) | (TCG_REG_TMP2 << 5) | data);
    if ((op & MO_SIGN) && size < MO_64) {
        tcg_out_sxt(s, type, size, data, data);
    }
    l->acquire_load = true;
    l->type = type;
    l->oi = oi;
    l->datalo_reg = data;
    l->raddr = tcg_splitwx_to_rx(s->code_ptr);
}
