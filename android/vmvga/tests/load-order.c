/* SPDX-License-Identifier: LGPL-2.1-or-later
 * Exercise the production bidirectional scan without a QEMU build. */
#include <assert.h>
#include <stdbool.h>
#include <stdio.h>
enum { alu, INDEX_op_set_label, INDEX_op_mb, INDEX_op_call, INDEX_op_plugin_cb,
       INDEX_op_plugin_mem_cb, INDEX_op_qemu_st, load, branch, effect, store128 };
enum { TCG_OPF_BB_END=1, TCG_OPF_CALL_CLOBBER=2, TCG_OPF_SIDE_EFFECTS=4, TCG_OPF_BB_EXIT=8 };
static const struct { unsigned flags; } tcg_op_defs[] = {
    [load]={2}, [INDEX_op_qemu_st]={2}, [branch]={1}, [effect]={4}, [store128]={2}
};
typedef struct TCGOp { unsigned opc; bool release; struct TCGOp *prev,*next; } TCGOp;
typedef struct { bool tso; } TCGContext;
#define QTAILQ_NEXT(op, link) ((op)->next)
#define QTAILQ_PREV(op, link) ((op)->prev)
static bool sanaka_release_pair(TCGContext *s, const TCGOp *mb, const TCGOp *st)
{
    return s->tso && mb && mb->opc==INDEX_op_mb && mb->release && st && st->opc==INDEX_op_qemu_st;
}
#include "../load-order.c.inc"
int main(void)
{
    TCGContext s={true};
    TCGOp p[50]={0};
    for(unsigned i=1;i<50;++i) {p[i-1].next=p+i;p[i].prev=p+i-1;}
    p[0].opc=load;
    unsigned cases=0;
    for(int n=3;n<=49;n++) {
        p[n].opc=INDEX_op_mb;
        for(int i=1;i<n-1;i++) {
            p[i].opc=INDEX_op_mb;p[i].release=true;p[i+1].opc=INDEX_op_qemu_st;
            for(int enabled=0;enabled<=1;enabled++) {
                s.tso=enabled;
                bool expected=enabled && n<=40;
                assert((sn_next_memory_op(&s,p,true)==p+n)==expected);
                assert((sn_next_memory_op(&s,p+n,false)==p)==expected);
                cases++;
            }
            for(int op=INDEX_op_set_label;op<=store128;op++) {
                p[i].opc=op;p[i].release=false;
                assert(sn_next_memory_op(&s,p,true)!=p+n);
                assert(sn_next_memory_op(&s,p+n,false)!=p);
                cases++;
            }
            p[i].opc=p[i+1].opc=alu;
        }
        p[n].opc=alu;
    }
    printf("PASS %u load-order cases\n",cases);
}
