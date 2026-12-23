/* SPDX-License-Identifier: LGPL-2.1-or-later
 * Only inspect adjacent, single-word scalar ALU emissions. No labels, spills,
 * guest instruction boundaries, exceptions or relocation sites in a pair.
 * The consumer must overwrite the temporary, with no second use of it. */
unsigned sn_fused_mul, sn_fused_shift, sn_fused_mov;
static inline bool sn_pair(uint32_t *p)
{
    uint32_t a=p[0], b=p[1], dst=a&31, lhs=(b>>5)&31, rhs=(b>>16)&31;
    /* A 32-bit effective address wraps after addition. ADD/SUB Wd already
     * clears the top half. Only non-flag-setting, unshifted register or
     * immediate forms are equivalent (including the immediate LSL #12). */
    if (dst != 31 && b == (0x92407c00u | (dst << 5) | dst) &&
        ((a & 0xbf800000u) == 0x91000000u || (a & 0xbfe0fc00u) == 0x8b000000u)) {
        p[0] = a & 0x7fffffffu;
        qatomic_inc(&sn_fused_mov);
        return true;
    }
    if (dst==31 || (b&31)!=dst || ((a^b)>>31) || (lhs==dst)==(rhs==dst))return false;
    uint32_t other=lhs==dst?rhs:lhs;
    uint32_t opcode=b&0x7fe0fc00u;
    if (opcode!=0x0b000000 && opcode!=0x0a000000 && opcode!=0x2a000000 && opcode!=0x4a000000)return false;
    if ((a&0x7fe0fc00u)==0x1b007c00 && opcode==0x0b000000) {
        p[0]=(a&~0x7c00u)|(other<<10);
        qatomic_inc(&sn_fused_mul);
        return true;
    }
    unsigned r=(a>>16)&63, imms=(a>>10)&63, bits=32u<<(a>>31);
    uint32_t kind=a&0x7fc00000u, sf=(bits==64?0x400000u:0);
    unsigned shift,amount,src=(a>>5)&31;
    if ((a&0x7fe0ffe0u)==0x2a0003e0) { // ORR Zd, ZR, Zm
        src=(a>>16)&31;shift=amount=0;qatomic_inc(&sn_fused_mov);
    } else if ((kind==(0x53000000|sf) || kind==(0x13000000|sf)) && imms==bits-1 && r<bits) {
        shift=(a&0x40000000)?1:2;amount=r;qatomic_inc(&sn_fused_shift);
    } else if (kind==(0x53000000|sf) && r==imms+1 && r<bits) {
        shift=0;amount=bits-r;qatomic_inc(&sn_fused_shift);
    } else return false;
    p[0]=(b&0xffe0001f)|(other<<5)|(src<<16)|(shift<<22)|(amount<<10);
    return true;
}
