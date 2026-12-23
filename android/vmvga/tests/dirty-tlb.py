"""Compare the optimized dirty reset against the original QEMU function."""
from pathlib import Path
import argparse, tempfile, subprocess

parser = argparse.ArgumentParser()
parser.add_argument('original', type=Path)
parser.add_argument('candidate', type=Path)
parser.add_argument('--cc', default='cc')
args = parser.parse_args()


def extract(file, name):
    code = file.read_text('utf8')
    def function(signature):
        pos = code.index(signature)
        return code[pos:code.index('\n}', pos)+2]
    body = function('static void tlb_reset_dirty_range_locked(') + '\n' + function('void tlb_reset_dirty(CPUState *cpu,')
    body += '\n' + function('static inline void tlb_set_dirty1_locked(') + '\n' + function('static void tlb_set_dirty(CPUState *cpu,')
    return body.replace('tlb_reset_dirty', name).replace('tlb_set_dirty',name+'_set')


prelude = '''
#include <assert.h>
#include <stdint.h>
#include <string.h>
#include <stdio.h>
#define NB_MMU_MODES 22
#define CPU_VTLB_SIZE 8
#define MMU_DATA_STORE 1
#define TARGET_PAGE_MASK (~(uintptr_t)4095)
#define TLB_INVALID_MASK 1
#define TLB_MMIO 2
#define TLB_DISCARD_WRITE 4
#define TLB_NOTDIRTY 8
#define qatomic_set(a,b) (*(a)=(b))
#define ctz32(x) __builtin_ctz(x)
#define qemu_spin_lock(x) assert(!(*(x))++)
#define qemu_spin_unlock(x) assert(1==(*(x))--)
#define tlb_n_entries(f) 64
#define cpu_tlb_fast(cpu,i) (&(cpu)->neg.tlb.f[i])
#define tlb_entry(cpu,i,addr) (&(cpu)->neg.tlb.f[i].table[((addr)>>12)&63])
#define assert_cpu_is_self(cpu) assert((cpu)!=NULL)
typedef uintptr_t vaddr;
typedef uint32_t MMUIdxMap;
typedef struct { uintptr_t addr_write, addend; } CPUTLBEntry;
typedef struct { unsigned slow_flags[2]; } CPUTLBEntryFull;
typedef struct { CPUTLBEntry table[64]; } CPUTLBDescFast;
typedef struct { CPUTLBEntryFull fulltlb[64], vfulltlb[8]; CPUTLBEntry vtable[8]; } CPUTLBDesc;
typedef struct { struct { struct { CPUTLBDesc d[22]; CPUTLBDescFast f[22];
    struct { unsigned dirty; int lock; } c; } tlb; } neg; } CPUState;
'''
driver = r'''
static unsigned seed = 109;
static unsigned next(void) { seed ^= seed<<13; seed ^= seed>>17; seed ^= seed<<5; return seed; }
int main(void) {
    CPUState a,b;
    for (int trial = 0; trial < 8192; trial++) {
        memset(&a,0,sizeof(a));
        unsigned modes = trial < 22 ? 1u<<trial : trial==22 ? 0 : trial==23 ? 0x3fffff : next()&0x3fffff;
        a.neg.tlb.c.dirty = modes;
        for (int i=0; i<22; i++) for (int j=0; j<72; j++) {
            CPUTLBDesc *d=&a.neg.tlb.d[i];
            CPUTLBEntry *e = j<64 ? &a.neg.tlb.f[i].table[j] : &d->vtable[j-64];
            CPUTLBEntryFull *f = j<64 ? &d->fulltlb[j] : &d->vfulltlb[j-64];
            e->addr_write = (modes>>i&1) && (next()&3) ? ((next()&63)<<12) | (next()%3 ? 0 : next()&15) : UINTPTR_MAX;
            e->addend = (next()&63)<<12;
            f->slow_flags[1] = next()%3 ? 0 : next()&15;
        }
        b=a;
        uintptr_t start=(next()&63)<<12, length=(next()&127)<<12;
        reference(&a,start,length);
        candidate(&b,start,length);
        assert(!memcmp(&a,&b,sizeof(a)));
        uintptr_t page=(trial&63)<<12;
        for (int i=0;i<22;i++) if (modes>>i&1) {
            tlb_entry(&a,i,page)->addr_write=tlb_entry(&b,i,page)->addr_write=page|TLB_NOTDIRTY;
            a.neg.tlb.d[i].vtable[i%8].addr_write=b.neg.tlb.d[i].vtable[i%8].addr_write=page|TLB_NOTDIRTY;
        }
        reference_set(&a,page+91);
        candidate_set(&b,page+91);
        assert(!memcmp(&a,&b,sizeof(a)));
    }
    printf("PASS 8192 reset and set comparisons, 22 MMU modes, main and victim write flags, %u-bit pointers\n", (unsigned)sizeof(uintptr_t)*8);
}
'''
with tempfile.TemporaryDirectory() as tmp:
    src = Path(tmp)/'dirty.c'
    exe = Path(tmp)/'dirty.exe'
    src.write_text('\n'.join([prelude, extract(args.original,'reference'), extract(args.candidate,'candidate'), driver]), 'utf8')
    subprocess.run([args.cc,'-O2',src,'-o',exe],check=True)
    subprocess.run([exe],check=True)
