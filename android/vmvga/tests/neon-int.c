/* SPDX-License-Identifier: LGPL-2.1-or-later
 * ARM64 differential test. Compile with NDK clang -O2 -fno-vectorize.
 */
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include "../neon-int.c.inc"

typedef union {
    uint8_t b[32];
    int8_t s[32];
    int16_t w[16];
    uint32_t d[8];
    uint64_t q[4];
} Vec;

static Vec reference(int op, Vec x, Vec y, int width)
{
    Vec v = {0};
    int mask = width == 8 ? 7 : 15;
    for (int i = 0; i < width; i++) {
        int j = i / 2;
        switch (op) {
        case 0:
            v.b[i] = y.s[i] < 0 ? 0 : x.b[(i & ~mask) | (y.b[i] & mask)];
            break;
        case 1:
            v.q[i/8] += abs(x.b[i] - y.b[i]);
            break;
        case 2:
            if (!(i & 1)) {
                int p = x.b[i]*y.s[i] + x.b[i+1]*y.s[i+1];
                v.w[j] = p < -32768 ? -32768 : p > 32767 ? 32767 : p;
            }
            break;
        case 3:
            v.w[j] = (x.w[j]*y.w[j] + 16384) >> 15;
            break;
        case 4:
            if (!(i & 1)) v.d[i/4] += (uint32_t)(x.w[j]*y.w[j]);
            break;
        case 5:
            if (!(i & 7)) v.q[i/8] = (uint64_t)x.d[i/4]*y.d[i/4];
            break;
        case 6:
            if (!(i & 7)) v.q[i/8] = (int64_t)(int32_t)x.d[i/4]*(int32_t)y.d[i/4];
            break;
        case 7:case 8:case 11:case 12: {
            int k=i&mask, offset=(i&~mask)+2*(k& (mask>>1));
            Vec *a=k>mask/2?&y:&x;
            int32_t t=(int32_t)a->d[offset/4];
            if(op==7)v.w[j]=t<-32768?-32768:t>32767?32767:t;
            if(op==8)v.w[j]=(uint16_t)(t<0?0:t>65535?65535:t);
            if(op==11)v.w[j]=a->w[offset/2]+a->w[(offset/2)^1];
            if(op==12)v.d[i/4]=a->d[offset/4]+a->d[(offset/4)^1];
            break;
        }
        case 9:v.w[j]=(x.w[j]*y.w[j])>>16;break;
        case 10:v.w[j]=((uint32_t)(uint16_t)x.w[j]*(uint16_t)y.w[j])>>16;break;
        }
    }
    return v;
}

int main(void)
{
    unsigned tests = 0;
    for (int trial = 0; trial < 4096; trial++) {
        Vec x, y;
        for (int i = 0; i < 32; i++) {
            x.b[i] = trial == 0 ? (i & 1 ? 128 : 0) : trial < 3 ? 255 : rand();
            y.b[i] = trial == 0 ? x.b[i] : trial == 1 ? 127 : trial == 2 ? 128 : rand();
        }
        for(int alias=0;alias<3;alias++){
            Vec a=x,b=y,z={0};
            Vec *dst=alias==1?&a:alias==2?&b:&z;
            sn_permd(dst,&a,&b);
            for(int i=0;i<8;i++)if(dst->d[i]!=y.d[x.d[i]&7])return 1;
            tests++;
        }
        for (int n = 8; n <= 32; n *= 2) {
            for (int op = 0; op < 13; op++) {
                Vec expected = reference(op, x, y, n);
                for (int alias = 0; alias < 3; alias++) {
                    Vec a = x, b = y, z = {0};
                    Vec *dst = alias == 1 ? &a : alias == 2 ? &b : &z;
                    Vec old = *dst;
                    switch (op) {
                    case 0: SN_PACKED_INT(pshufb, dst, &a, &b, n); break;
                    case 1: SN_PACKED_INT(psadbw, dst, &a, &b, n); break;
                    case 2: SN_PACKED_INT(pmaddubsw, dst, &a, &b, n); break;
                    case 3: SN_PACKED_INT(pmulhrsw, dst, &a, &b, n); break;
                    case 4: SN_PACKED_INT(pmaddwd, dst, &a, &b, n); break;
                    case 5: SN_PACKED_INT(pmuludq, dst, &a, &b, n); break;
                    case 6: SN_PACKED_INT(pmuldq, dst, &a, &b, n); break;
                    case 7: SN_PACKED_INT(packssdw, dst, &a, &b, n); break;
                    case 8: SN_PACKED_INT(packusdw, dst, &a, &b, n); break;
                    case 9: SN_PACKED_INT(pmulhw, dst, &a, &b, n); break;
                    case 10: SN_PACKED_INT(pmulhuw, dst, &a, &b, n); break;
                    case 11: SN_PACKED_INT(phaddw, dst, &a, &b, n); break;
                    case 12: SN_PACKED_INT(phaddd, dst, &a, &b, n); break;
                    }
                    if (memcmp(dst, &expected, n) || memcmp(dst->b+n, old.b+n, 32-n)) {
                        printf("FAIL trial=%d op=%d bytes=%d alias=%d\n", trial, op, n, alias);
                        return 1;
                    }
                    tests++;
                }
            }
        }
    }
    printf("PASS %u comparisons\n", tests);
    return 0;
}
