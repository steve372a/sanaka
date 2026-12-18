/* SPDX-License-Identifier: LGPL-2.1-or-later
 * A packed operation may only skip SoftFloat if every operand and result
 * is normal and bounded, and no new sticky exception is possible. Restrict
 * inputs to [2^-30,2^31). Even cancellation cannot underflow in this range.
 * Keep QEMU's original path for zero inputs, traps and unusual modes. */
static inline bool sn_packed(float_status *status, void *out, const void *a,
                             const void *b, int bits, int op)
{
#if !defined(__FAST_MATH__) && (defined(__x86_64__) || defined(__aarch64__)) && !HOST_BIG_ENDIAN
    if (op < 1 || op > 3 || !(status->float_exception_flags & float_flag_inexact) ||
        get_float_rounding_mode(status) != float_round_nearest_even) {
        return false;
    }
    if (bits == 32) {
        typedef float Vec __attribute__((vector_size(16)));
        Vec x,y,z;
        for (int i = 0; i < 4; i++) {
            unsigned u = (ldl_le_p((const char *)a+i*4) >> 23) & 255;
            unsigned v = (ldl_le_p((const char *)b+i*4) >> 23) & 255;
            if (u-97 > 60 || v-97 > 60) {
                return false;
            }
        }
        memcpy(&x,a,16);
        memcpy(&y,b,16);
        z = op == 1 ? x+y : op == 2 ? x-y : x*y;
        memcpy(out,&z,16);
    } else {
        typedef double Vec __attribute__((vector_size(16)));
        Vec x,y,z;
        for (int i = 0; i < 2; i++) {
            unsigned u = (ldq_le_p((const char *)a+i*8) >> 52) & 2047;
            unsigned v = (ldq_le_p((const char *)b+i*8) >> 52) & 2047;
            if (u-993 > 60 || v-993 > 60) {
                return false;
            }
        }
        memcpy(&x,a,16);
        memcpy(&y,b,16);
        z = op == 1 ? x+y : op == 2 ? x-y : x*y;
        memcpy(out,&z,16);
    }
    return true;
#else
    return false;
#endif
}
