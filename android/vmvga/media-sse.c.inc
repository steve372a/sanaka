/* SPDX-License-Identifier: LGPL-2.1-or-later */
/* PCM, video and compositors often have zero lanes. Normal-or-zero inputs
 * exclude NaNs and denormals. Select B for ties, including opposite zeros.
 * Never write a partial YMM result when a later lane needs SoftFloat. */
static inline uint32x4_t sn_media_invalid(uint32x4_t magnitude, uint32_t bound)
{
    uint32x4_t denormal = vandq_u32(vcgtq_u32(magnitude, vdupq_n_u32(0)),
                                    vcltq_u32(magnitude, vdupq_n_u32(0x00800000)));
    return vorrq_u32(denormal, vcgeq_u32(magnitude, vdupq_n_u32(bound)));
}

static inline bool sn_media_clamp(void *dst, const void *left, const void *right,
                                  int width, bool maximum)
{
    uint32x4_t a[2], b[2], bad = vdupq_n_u32(0);
    for (int i = 0; i < width / 16; i++) {
        memcpy(&a[i], (const uint8_t *)left + 16*i, 16);
        memcpy(&b[i], (const uint8_t *)right + 16*i, 16);
        uint32x4_t mask = vdupq_n_u32(0x7fffffff);
        bad = vorrq_u32(bad, sn_media_invalid(vandq_u32(a[i], mask), 0x7f800000));
        bad = vorrq_u32(bad, sn_media_invalid(vandq_u32(b[i], mask), 0x7f800000));
    }
    if (vmaxvq_u32(bad)) return false;
    for (int i = 0; i < width / 16; i++) {
        float32x4_t x = vreinterpretq_f32_u32(a[i]), y = vreinterpretq_f32_u32(b[i]);
        uint32x4_t choose = maximum ? vcgtq_f32(x, y) : vcltq_f32(x, y);
        uint32x4_t out = vbslq_u32(choose, a[i], b[i]);
        memcpy((uint8_t *)dst + 16*i, &out, 16);
    }
    return true;
}

static inline bool sn_media_to_int(float_status *s, void *dst, const void *src,
                                   int width, bool truncate)
{
    int mode = truncate ? float_round_to_zero : get_float_rounding_mode(s);
    if (!(s->float_exception_flags & float_flag_inexact) ||
        (unsigned)mode > float_round_to_zero) return false;
    uint32x4_t in[2], bad = vdupq_n_u32(0);
    for (int i = 0; i < width / 16; i++) {
        memcpy(&in[i], (const uint8_t *)src + 16*i, 16);
        uint32x4_t mag = vandq_u32(in[i], vdupq_n_u32(0x7fffffff));
        /* Both signs of 2^31 and larger go through the x86 indefinite rule. */
        bad = vorrq_u32(bad, sn_media_invalid(mag, 0x4f000000));
    }
    if (vmaxvq_u32(bad)) return false;
    for (int i = 0; i < width / 16; i++) {
        float32x4_t x = vreinterpretq_f32_u32(in[i]);
        int32x4_t out;
        switch (mode) {
        case float_round_nearest_even: out = vcvtnq_s32_f32(x); break;
        case float_round_down: out = vcvtmq_s32_f32(x); break;
        case float_round_up: out = vcvtpq_s32_f32(x); break;
        default: out = vcvtq_s32_f32(x); break;
        }
        memcpy((uint8_t *)dst + 16*i, &out, 16);
    }
    return true;
}
