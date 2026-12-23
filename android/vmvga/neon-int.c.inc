/* SPDX-License-Identifier: LGPL-2.1-or-later
 * x86 packed-integer helpers on little-endian AArch64. Each AVX2 lane has
 * its own shuffle table. Never read beyond an MMX operand or clear upper YMM.
 */
#include <arm_neon.h>

static inline void sn_permd(void *dst,const void *indices,const void *data)
{
    uint8x16x2_t table=vld1q_u8_x2(data);
    uint8x16_t result[2];
    for(int i=0;i<2;i++){
        uint32x4_t idx;
        memcpy(&idx,(const uint8_t*)indices+16*i,16);
        idx=vmulq_n_u32(vandq_u32(idx,vdupq_n_u32(7)),0x04040404);
        idx=vaddq_u32(idx,vdupq_n_u32(0x03020100));
        result[i]=vqtbl2q_u8(table,vreinterpretq_u8_u32(idx));
    }
    memcpy(dst,result,32);
}

static inline uint8x16_t sn_pmuldq(uint8x16_t a,uint8x16_t b,int bytes)
{
    return vreinterpretq_u8_s64(vmull_s32(vmovn_s64(vreinterpretq_s64_u8(a)),
                                           vmovn_s64(vreinterpretq_s64_u8(b))));
}

static inline uint8x16_t sn_pmulhw(uint8x16_t a,uint8x16_t b,int bytes)
{
    int16x8_t x=vreinterpretq_s16_u8(a), y=vreinterpretq_s16_u8(b);
    return vreinterpretq_u8_s16(vcombine_s16(vshrn_n_s32(vmull_s16(vget_low_s16(x),vget_low_s16(y)),16),
                                              vshrn_n_s32(vmull_high_s16(x,y),16)));
}

static inline uint8x16_t sn_pmulhuw(uint8x16_t a,uint8x16_t b,int bytes)
{
    uint16x8_t x=vreinterpretq_u16_u8(a), y=vreinterpretq_u16_u8(b);
    return vreinterpretq_u8_u16(vcombine_u16(vshrn_n_u32(vmull_u16(vget_low_u16(x),vget_low_u16(y)),16),
                                              vshrn_n_u32(vmull_high_u16(x,y),16)));
}

static inline uint8x16_t sn_packssdw(uint8x16_t a,uint8x16_t b,int bytes)
{
    int16x4_t x=vqmovn_s32(vreinterpretq_s32_u8(a)), y=vqmovn_s32(vreinterpretq_s32_u8(b));
    if(bytes==8)x=vreinterpret_s16_s32(vzip1_s32(vreinterpret_s32_s16(x),vreinterpret_s32_s16(y)));
    return vreinterpretq_u8_s16(vcombine_s16(x,y));
}

static inline uint8x16_t sn_packusdw(uint8x16_t a,uint8x16_t b,int bytes)
{
    uint16x4_t x=vqmovun_s32(vreinterpretq_s32_u8(a)), y=vqmovun_s32(vreinterpretq_s32_u8(b));
    if(bytes==8)x=vreinterpret_u16_u32(vzip1_u32(vreinterpret_u32_u16(x),vreinterpret_u32_u16(y)));
    return vreinterpretq_u8_u16(vcombine_u16(x,y));
}

static inline uint8x16_t sn_phaddw(uint8x16_t a,uint8x16_t b,int bytes)
{
    uint16x8_t x=vreinterpretq_u16_u8(a), y=vreinterpretq_u16_u8(b);
    if(bytes==8)return vreinterpretq_u8_u16(vcombine_u16(vpadd_u16(vget_low_u16(x),vget_low_u16(y)),vdup_n_u16(0)));
    return vreinterpretq_u8_u16(vpaddq_u16(x,y));
}

static inline uint8x16_t sn_phaddd(uint8x16_t a,uint8x16_t b,int bytes)
{
    uint32x4_t x=vreinterpretq_u32_u8(a), y=vreinterpretq_u32_u8(b);
    if(bytes==8)return vreinterpretq_u8_u32(vcombine_u32(vpadd_u32(vget_low_u32(x),vget_low_u32(y)),vdup_n_u32(0)));
    return vreinterpretq_u8_u32(vpaddq_u32(x,y));
}

static inline uint8x16_t sn_pshufb(uint8x16_t a, uint8x16_t b, int bytes)
{
    /* TBL returns zero for out-of-range indices, including bit 7 set. */
    return vqtbl1q_u8(a, vandq_u8(b, vdupq_n_u8(bytes == 8 ? 0x87 : 0x8f)));
}

static inline uint8x16_t sn_psadbw(uint8x16_t a, uint8x16_t b, int bytes)
{
    return vreinterpretq_u8_u64(vpaddlq_u32(vpaddlq_u16(vpaddlq_u8(vabdq_u8(a, b)))));
}

static inline uint8x16_t sn_pmaddubsw(uint8x16_t a, uint8x16_t b, int bytes)
{
    int8x16_t s = vreinterpretq_s8_u8(b);
    int16x8_t lo = vmulq_s16(vreinterpretq_s16_u16(vmovl_u8(vget_low_u8(a))),
                              vmovl_s8(vget_low_s8(s)));
    int16x8_t hi = vmulq_s16(vreinterpretq_s16_u16(vmovl_high_u8(a)), vmovl_high_s8(s));
    return vreinterpretq_u8_s16(vcombine_s16(vqmovn_s32(vpaddlq_s16(lo)),
                                             vqmovn_s32(vpaddlq_s16(hi))));
}

static inline uint8x16_t sn_pmulhrsw(uint8x16_t a, uint8x16_t b, int bytes)
{
    int16x8_t x = vreinterpretq_s16_u8(a), y = vreinterpretq_s16_u8(b);
    /* -32768 * -32768 must wrap to 0x8000, so SQRDMULH would be wrong. */
    int32x4_t lo = vmull_s16(vget_low_s16(x), vget_low_s16(y));
    int32x4_t hi = vmull_high_s16(x, y);
    return vreinterpretq_u8_s16(vcombine_s16(vrshrn_n_s32(lo, 15), vrshrn_n_s32(hi, 15)));
}

static inline uint8x16_t sn_pmaddwd(uint8x16_t a, uint8x16_t b, int bytes)
{
    int16x8_t x = vreinterpretq_s16_u8(a), y = vreinterpretq_s16_u8(b);
    return vreinterpretq_u8_s32(vpaddq_s32(vmull_s16(vget_low_s16(x), vget_low_s16(y)),
                                           vmull_high_s16(x, y)));
}

static inline uint8x16_t sn_pmuludq(uint8x16_t a, uint8x16_t b, int bytes)
{
    uint32x2_t x = vmovn_u64(vreinterpretq_u64_u8(a));
    uint32x2_t y = vmovn_u64(vreinterpretq_u64_u8(b));
    return vreinterpretq_u8_u64(vmull_u32(x, y));
}

#define SN_PACKED_INT(op, dst, left, right, width) do {                      \
    uint8_t *sn_d = (uint8_t *)(dst);                                       \
    const uint8_t *sn_a = (const uint8_t *)(left);                           \
    const uint8_t *sn_b = (const uint8_t *)(right);                          \
    for (int off = 0; off < (width); off += 16) {                            \
        uint8x16_t x = {0}, y = {0};                                        \
        const int count = (width) == 8 ? 8 : 16;                             \
        memcpy(&x, sn_a + off, count);                                       \
        memcpy(&y, sn_b + off, count);                                       \
        uint8x16_t z = sn_##op(x, y, count);                                 \
        memcpy(sn_d + off, &z, count);                                       \
    }                                                                        \
} while (0)
