/* SPDX-License-Identifier: LGPL-2.1-or-later
 * Check the exact AArch64 encoding, including rejection of unsafe pairs. */
#include <stdint.h>
#include <stdbool.h>
#include <stdio.h>
#include <assert.h>
#define qatomic_inc(p) (++*(p))
#include "../fuse-arm64.c.inc"

static unsigned cases;
static void pair(uint32_t a,uint32_t b,uint32_t expected)
{
    uint32_t p[]={a,b};
    assert(sn_pair(p)==(expected!=0));
    assert(p[0]==(expected?expected:a) && p[1]==b);
    cases++;
}
int main(void)
{
    for(unsigned wide=0;wide<=1;wide++){
        uint32_t sf=wide<<31,n=wide<<22, bits=wide?64:32;
        for(unsigned rd=0;rd<31;rd++){
            unsigned rm=(rd+1)%31,rn=(rd+2)%31,addend=(rd+3)%31;
            if (wide) {
                uint32_t clear=0x92407c00u|(rd<<5)|rd;
                uint32_t imm=0x91400400u|(rn<<5)|rd;
                uint32_t reg=0x8b000000u|(rm<<16)|(rn<<5)|rd;
                pair(imm,clear,imm&0x7fffffffu);
                pair(imm|0x40000000u,clear,imm^0xc0000000u);
                pair(reg,clear,reg&0x7fffffffu);
                pair(reg|0x40000000u,clear,reg^0xc0000000u);
                pair(reg|0x20000000u,clear,0);
                pair(reg|0x400u,clear,0);
                pair(imm,clear^1u,0);
            }
            uint32_t mul=sf|0x1b007c00|(rm<<16)|(rn<<5)|rd;
            uint32_t add=sf|0x0b000000|(addend<<16)|(rd<<5)|rd;
            uint32_t madd=sf|0x1b000000|(rm<<16)|(addend<<10)|(rn<<5)|rd;
            pair(mul,add,madd);
            pair(mul,sf|0x0b000000|(rd<<16)|(addend<<5)|rd,madd);
            pair(mul,add^0x80000000,0);
            pair(mul,add|0x20000000,0);
            pair(mul,(add&~31u)|rn,0);
            pair(mul,sf|0x0b000000|(rd<<16)|(rd<<5)|rd,0);
            pair(sf|0x2a0003e0|(rn<<16)|rd,add,sf|0x0b000000|(rn<<16)|(addend<<5)|rd);
            for(unsigned sh=1;sh<bits;sh++){
                uint32_t a=sf|n|(rn<<5)|rd;
                uint32_t b=sf|0x4a000000|(addend<<16)|(rd<<5)|rd;
                uint32_t c=sf|0x4a000000|(rn<<16)|(sh<<10)|(addend<<5)|rd;
                pair(a|0x53000000|((bits-sh)<<16)|((bits-sh-1)<<10),b,c);
                pair(a|0x53000000|(sh<<16)|((bits-1)<<10),b,c|0x400000);
                pair(a|0x13000000|(sh<<16)|((bits-1)<<10),b,c|0x800000);
                pair(a|0x13000000|(sh<<16)|((bits-1)<<10),b|0x400,0);
            }
        }
    }
    printf("PASS %u encodings, MADD %u, shifts %u, MOV %u\n",cases,sn_fused_mul,sn_fused_shift,sn_fused_mov);
}
