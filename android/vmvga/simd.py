"""Build Android x86 helpers from the prepared sources without modifying desktop QEMU."""
from pathlib import Path

here = Path(__file__).resolve().parent
ops = ('pshufb', 'psadbw', 'pmaddubsw', 'pmulhrsw', 'pmaddwd', 'pmuludq')
extra = ('pmuldq','packssdw','packusdw','pmulhw','pmulhuw','phaddw','phaddd')


def once(text, old, new):
    if text.count(old) != 1:
        raise ValueError(f'Unexpected QEMU source near {old[:70]}')
    return text.replace(old, new)


def stage_helpers(qemu, dest):
    fpu = (qemu/'target/i386/tcg/fpu_helper.c').read_text('utf8')
    header = (qemu/'target/i386/ops_sse.h').read_text('utf8')
    # Keep MMX, XMM and YMM dispatch in QEMU. The original implementation
    # remains available in reference builds and for other host architectures.
    include = '#include "sanaka-packed.c.inc"'
    fpu = once(fpu, include, include + '''
#if defined(__aarch64__) && defined(__ARM_NEON) && !HOST_BIG_ENDIAN && !defined(SANAKA_SCALAR)
#include "neon-int.c.inc"
/* Positive/negative normal inputs, exponents -30..30. Exact cancellation
 * produces zero or at least 2^-106 for f32 and 2^-164 for f64. Fused rounding
 * is required. Fall back for negated/alternating variants and unusual modes. */
static inline bool sn_fma(float_status *status,void *out,const void *a,const void *b,
                          const void *c,int bits,int width,int flags,int flip)
{
    if(flags || flip || !(status->float_exception_flags & float_flag_inexact) ||
       get_float_rounding_mode(status)!=float_round_nearest_even)return false;
    const uint8_t *args[3]={a,b,c};
    for(int j=0;j<3;j++)for(int i=0;i<width;i+=bits/8){
        if(bits==32){
            if(((ldl_le_p(args[j]+i)>>23)&255u)-97u>60u)return false;
        } else if(((ldq_le_p(args[j]+i)>>52)&2047u)-993u>60u)return false;
    }
    uint8_t tmp[32];
    for(int i=0;i<width;i+=16){
        if(bits==32){
            float32x4_t x,y,z;
            memcpy(&x,args[0]+i,16);memcpy(&y,args[1]+i,16);memcpy(&z,args[2]+i,16);
            z=vfmaq_f32(z,x,y);memcpy(tmp+i,&z,16);
        }else{
            float64x2_t x,y,z;
            memcpy(&x,args[0]+i,16);memcpy(&y,args[1]+i,16);memcpy(&z,args[2]+i,16);
            z=vfmaq_f64(z,x,y);memcpy(tmp+i,&z,16);
        }
    }
    memcpy(out,tmp,width);return true;
}
/* Commit neither half until both halves passed the SoftFloat guards. */
static inline bool sn_packed_wide(float_status *status, void *out,
                                  const void *left, const void *right,
                                  int bits, int op, int width)
{
    if (width == 16) {
        return sn_packed(status, out, left, right, bits, op);
    }
    uint8_t tmp[32];
    if (!sn_packed(status, tmp, left, right, bits, op) ||
        !sn_packed(status, tmp + 16, (const uint8_t *)left + 16,
                   (const uint8_t *)right + 16, bits, op)) {
        return false;
    }
    memcpy(out, tmp, 32);
    return true;
}
#else
#define sn_fma(st,d,a,b,c,bits,width,flags,flip) false
#define sn_packed_wide(st,d,v,s,b,op,w) ((w) == 16 && sn_packed(st,d,v,s,b,op))
#endif''')
    # Division of two normal bounded inputs remains normal in either precision.
    # Keep the sticky inexact and rounding-mode checks in the shared helper.
    packed = (qemu/'target/i386/tcg/sanaka-packed.c.inc').read_text('utf8')
    packed = once(packed, 'op > 3', 'op > 4')
    if packed.count('x-y : x*y;') != 2:
        raise ValueError('Unexpected packed helper')
    packed = packed.replace('x-y : x*y;', 'x-y : op == 3 ? x*y : x/y;')
    (dest/'sanaka-packed.c.inc').write_text(packed,encoding='utf8')
    header = once(header, '#define SN_FP_div 0', '#define SN_FP_div 4')
    anchor='void helper_vpermd_ymm(Reg *d, Reg *v, Reg *s)\n{'
    header=once(header,anchor,anchor+'\n#ifdef SN_PACKED_INT\n    sn_permd(d,v,s);return;\n#endif')
    anchor='        int i;'+(' '*65)+'\\\n        for (i = 0; i < num; i++) {'
    prefix,body=header.split('#define SSE_HELPER_FMAP(',1)
    body=once(body,anchor,'        if (sn_fma(&env->sse_status,d,a,b,c, (8<<SHIFT)*8/(num),8<<SHIFT,flags,flip))return; \\\n'+anchor)
    header=prefix+'#define SSE_HELPER_FMAP('+body
    macros = {'pmulhrsw':'SSE_HELPER_W(helper_pmulhrsw, FMULHRSW)',
              'pmulhw':'SSE_HELPER_W(helper_pmulhw, FMULHW)',
              'pmulhuw':'SSE_HELPER_W(helper_pmulhuw, FMULHUW)',
              'phaddw':'SSE_HELPER_HW(phaddw, FADD)', 'phaddd':'SSE_HELPER_HL(phaddd, FADD)'}
    for op in ops+extra:
        fn = 'void glue(helper_' + op + ', SUFFIX)(CPUX86State *env, Reg *d, Reg *v, Reg *s)\n{'
        body = f'\n    SN_PACKED_INT({op}, d, v, s, 8 << SHIFT);'
        if op in macros:
            original = macros[op]
            header = once(header, original, '#ifdef SN_PACKED_INT\n' + fn + body +
                          '\n}\n#else\n' + original + '\n#endif')
        else:
            header = once(header, fn, fn + '\n#ifdef SN_PACKED_INT' + body +
                          '\n    return;\n#endif')
    for bits in (32, 64):
        before = f'if (SHIFT == 1 && sn_packed(&env->sse_status, d, v, s, {bits},'
        header = once(header, before, f'if (sn_packed_wide(&env->sse_status, d, v, s, {bits},')
    if header.count('SN_FP_ ## name))') != 2:
        raise ValueError('Expected both packed float helpers')
    header = header.replace('SN_FP_ ## name))', 'SN_FP_ ## name, 8 << SHIFT))')
    for name, text in [('fpu_helper.c', fpu), ('ops_sse.h', header),
                       ('neon-int.c.inc', (here/'neon-int.c.inc').read_text('utf8'))]:
        (dest/name).write_text(text, encoding='utf8', newline='\n')
