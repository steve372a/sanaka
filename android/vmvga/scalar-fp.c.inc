/* SPDX-License-Identifier: LGPL-2.1-or-later */
/* Normal operands within this exponent band cannot produce overflow,
 * underflow or denormal inputs. The only possible exception is inexact,
 * which must already be sticky. All other cases use the original helper. */
#define SN_SCALAR_OP(bits, native, frac, mask, low, span) \
static inline bool sn_scalar##bits(float_status *s, uint##bits##_t *out, \
                                    uint##bits##_t a, uint##bits##_t b, int op) \
{ \
    if (op < 1 || op > 4 || !(s->float_exception_flags & float_flag_inexact) || \
        get_float_rounding_mode(s)!=float_round_nearest_even || \
        ((a>>frac)&mask)-low>span || ((b>>frac)&mask)-low>span) return false; \
    native x,y,z; \
    memcpy(&x,&a,sizeof x);memcpy(&y,&b,sizeof y); \
    z=op==1 ? x+y : op==2 ? x-y : op==3 ? x*y : x/y; \
    memcpy(out,&z,sizeof z);return true; \
}
SN_SCALAR_OP(32,float,23,255u,72u,110u)
SN_SCALAR_OP(64,double,52,2047u,543u,960u)
#undef SN_SCALAR_OP
