"""Install checked transformations on the pinned Sanaka QEMU sources."""
import argparse
from pathlib import Path

parts = Path(__file__).resolve().parent / 'performance'


def prepare(src, android=False):
    files = {}

    def edit(file, old, new):
        dest = src / file
        original = files.get(dest) or dest.read_text('utf8')
        if new in original:
            return
        if original.count(old) != 1:
            raise ValueError(f'Unexpected {file} near {old[:70]}')
        files[dest] = original.replace(old, new)

    def include(file, name):
        files[src / file] = (parts / name).read_text('utf8')

    backend = 'block/block-backend.c'
    include('block/sanaka-boot.c.inc', 'boot.c.inc')
    anchor = 'static void drive_info_del(DriveInfo *dinfo);'
    edit(backend, anchor, '#include "sanaka-boot.c.inc"\n\n' + anchor)
    anchor = '    ret = bdrv_co_preadv_part(blk->root, offset, bytes, qiov, qiov_offset,'
    edit(backend, anchor, '''    if (qemu_get_current_aio_context() == qemu_get_aio_context() && blk == sn.blk) {
        sn_observe(blk, offset, bytes);
    }
''' + anchor)
    loop = 'system/runstate.c'
    anchor = 'int qemu_main_loop(void)\n{\n    int status = EXIT_SUCCESS;'
    edit(loop, anchor, 'void sanaka_boot_start(void);\nvoid sanaka_boot_stop(void);\n\n' + anchor + '\n    sanaka_boot_start();')
    anchor = '    return status;\n}\n\nvoid qemu_add_exit_notifier'
    edit(loop, anchor, '    sanaka_boot_stop();\n' + anchor)

    # Only combine adjacent descriptors of the same storage DMA operation.
    # dma_memory_map still splits at IOMMU and address-space boundaries.
    dma = 'void qemu_sglist_add(QEMUSGList *qsg, dma_addr_t base, dma_addr_t len);'
    edit('include/system/dma.h', dma, dma + '''
static inline void sn_storage_sg_add(QEMUSGList *sg, dma_addr_t base, dma_addr_t len)
{
    if (sg->nsg && len && len <= 1024 * 1024 && base <= UINT64_MAX - len) {
        ScatterGatherEntry *prev = &sg->sg[sg->nsg-1];
        if (prev->base < base && base - prev->base == prev->len &&
            prev->len <= 1024 * 1024 - len) {
            prev->len += len;
            sg->size += len;
            return;
        }
    }
    qemu_sglist_add(sg, base, len);
}''')
    for file, args in [('scsi/mptsas', '&req->qsg, addr, len'),
                       ('ide/pci', '&s->sg, bm->cur_prd_addr, sg_len'),
                       ('ide/ahci', 'sglist, le64_to_cpu(tbl[i].addr),')]:
        edit('hw/' + file + '.c', 'qemu_sglist_add(' + args, 'sn_storage_sg_add(' + args)

    qcow = 'block/qcow2.c'
    anchor = '        } else {\n            if (!aio && cur_bytes != bytes) {'
    edit(qcow, anchor, '''        } else if (!aio && cur_bytes == bytes) {
            return qcow2_co_preadv_task(bs, type, host_offset, offset, bytes,
                                        qiov, qiov_offset);
''' + anchor)
    anchor = '        if (!aio && cur_bytes != bytes) {\n            aio = aio_task_pool_new(QCOW2_MAX_WORKERS);'
    edit(qcow, anchor, '''        if (!aio && cur_bytes == bytes && !l2meta && !bs->encrypted) {
            /* Existing exclusive allocation. Overlap check already passed.
             * No COW metadata to commit or free, so avoid two lock cycles. */
            BLKDBG_CO_EVENT(bs->file, BLKDBG_WRITE_AIO);
            trace_qcow2_writev_data(qemu_coroutine_self(), host_offset);
            return bdrv_co_pwritev_part(s->data_file, host_offset, bytes,
                                        qiov, qiov_offset, 0);
        }
''' + anchor)

    # Android stages these two changes separately with its trained profile.
    if not android:
        experiment = (parts.parents[1]/'android/vmvga/boot-experiment.patch').read_text('utf8')
        for file in ['accel/tcg/cputlb.c','accel/tcg/tb-hash.h']:
            import re
            section = experiment.split('+++ b/'+file+'\n')[1].split('--- a/')[0]
            for hunk in re.split(r'^@@ .*? @@.*?\n',section,flags=re.M)[1:]:
                lines = hunk.splitlines(True)
                edit(file, ''.join(x[1:] for x in lines if not x.startswith('+')),
                     ''.join(x[1:] for x in lines if not x.startswith('-')))

    flags = 'include/exec/translation-block.h'
    anchor = '#define CF_BP_PAGE       0x00040000'
    edit(flags, anchor, '#define CF_SANAKA_TRACE  0x00100000 /* hot x86 trace */\n'+anchor)
    cpu = 'accel/tcg/cpu-exec.c'
    include('accel/tcg/sanaka-hot.c.inc','hot.c.inc')
    anchor = '/**\n * helper_lookup_tb_ptr:'
    edit(cpu, anchor, '#include "sanaka-hot.c.inc"\n\n'+anchor)
    for indent in ['    ','            ']:
        anchor = '\n'+indent+'tb = tb_lookup(cpu, s);\n'+indent+'if (tb == NULL) {'
        edit(cpu, anchor, '\n'+indent+'sn_select_trace(&s);'+anchor)
    emit = 'target/i386/tcg/emit.c.inc'
    anchor = '    gen_update_cc_op(s);\n    gen_jmp_rel(s, s->dflag, decode->immediate, 0);'
    edit(emit, anchor, '''    /* Extend hot 64-bit straight-line traces past short, forward JMPs.
     * Never cross a page, step/breakpoint boundary or a CALL. */
    if ((tb_cflags(s->base.tb) & CF_SANAKA_TRACE) && CODE64(s) && s->jmp_opt &&
        (decode->b == 0xeb || decode->b == 0xe9) &&
        (uint64_t)decode->immediate <= 32 &&
        translator_is_same_page(&s->base, s->pc + decode->immediate) &&
        s->pc + decode->immediate - s->base.pc_first < 512) {
        s->pc += decode->immediate;
        return;
    }
''' + anchor)
    stats = 'accel/tcg/tcg-stats.c'
    edit(stats,'struct tb_tree_stats {','struct tb_tree_stats {\n    size_t traces;')
    edit(stats,'    tst->nb_tbs++;','    tst->nb_tbs++;\n    tst->traces += !!(tb_cflags(tb) & CF_SANAKA_TRACE);')
    edit(stats,'    nb_tbs = tst.nb_tbs;',r'''    nb_tbs = tst.nb_tbs;
    g_string_append_printf(buf, "Sanaka traces %zu\n", tst.traces);''')
    for insn,helper in [('PSHUFD','pshufd'),('VPERMILPS_i','vpermilps_imm')]:
        anchor = f'UNARY_IMM_SSE({insn},'.ljust(26)+' '+helper+')'
        anchor = next((line for line in (src/emit).read_text('utf8').splitlines()
                       if line.startswith('UNARY_IMM_SSE('+insn+',')),anchor)
        edit(emit,anchor,'''static void gen_@INSN@(DisasContext *s, X86DecodedInsn *decode)
{
    unsigned imm = (uint8_t)decode->immediate;
    if (imm == 0xe4) {
        int len = vector_len(s,decode);
        tcg_gen_gvec_mov(MO_64, decode->op[0].offset, decode->op[1].offset, len, len);
    } else if (!s->vex_l && imm == (imm & 3) * 0x55 && !HOST_BIG_ENDIAN) {
        tcg_gen_gvec_dup_mem(MO_32, decode->op[0].offset,
                             decode->op[1].offset + (imm & 3)*4, 16, 16);
    } else {
        gen_unary_imm_sse(s, decode, gen_helper_@HELPER@_xmm, gen_helper_@HELPER@_ymm);
    }
}'''.replace('@INSN@',insn).replace('@HELPER@',helper))
    include('target/i386/tcg/sanaka-packed.c.inc','packed.c.inc')
    anchor = '#define SHIFT 0\n#include "ops_sse.h"'
    edit('target/i386/tcg/fpu_helper.c',anchor,'#include "sanaka-packed.c.inc"\n'+anchor)
    sse = 'target/i386/ops_sse.h'
    anchor = '#define SSE_HELPER_P(name, F)'
    edit(sse,anchor,'''#define SN_FP_add 1
#define SN_FP_sub 2
#define SN_FP_mul 3
#define SN_FP_min 0
#define SN_FP_max 0
#define SN_FP_div 0
''' + anchor)
    for bits,typ in [(32,'S'),(64,'D')]:
        anchor = f'        for (i = 0; i < {64//bits} << SHIFT; i++) {{'.ljust(72)+'\\\n'+f'            d->ZMM_{typ}(i) = F({bits},'
        edit(sse,anchor,'        if (SHIFT == 1 && sn_packed(&env->sse_status, d, v, s, '+str(bits)+',    \\\n                                    SN_FP_ ## name)) { return; }         \\\n'+anchor)
    for file, contents in files.items():
        if not file.exists() or contents != file.read_text('utf8'):
            file.write_text(contents,encoding='utf8',newline='\n')


if __name__ == '__main__':
    parser = argparse.ArgumentParser()
    parser.add_argument('source',type=Path)
    parser.add_argument('--android',action='store_true')
    args = parser.parse_args()
    prepare(args.source,args.android)
