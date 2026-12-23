"""ARM64 fast paths for x86 SSE with SoftFloat fallbacks."""

from simd import once


def stage_scalar(w):
    """Pass scalar SSE values directly. Helpers access sse_status, never TCG globals or guest RAM."""

    def patch(p, k, t):
        s = p.read_text("utf8")
        p.write_text(once(s, k, t), "utf8")

    decl = ""
    helpers = ""
    select = ""
    for i, op in enumerate(("add", "sub", "mul", "div"), 1):
        decl += f"DEF_HELPER_FLAGS_3(sn_{op}ss, TCG_CALL_NO_RWG, i32, env, i32, i32)\n"
        helpers += f"""uint32_t helper_sn_{op}ss(CPUX86State *env, uint32_t a, uint32_t b)
{{
    uint32_t out;
    if (sn_scalar32(&env->sse_status, &out, a, b, {i})) return out;
    return float32_{op}(a,b,&env->sse_status);
}}
"""
        select += f"        if (fn == gen_helper_{op}ss) scalar = gen_helper_sn_{op}ss;\n"
    decl += "DEF_HELPER_FLAGS_2(sn_truncss, TCG_CALL_NO_RWG, i32, env, i32)\n"
    decl += "DEF_HELPER_FLAGS_2(sn_dq2ss, TCG_CALL_NO_RWG, i32, env, i32)\n"
    helpers += """uint32_t helper_sn_dq2ss(CPUX86State *env, uint32_t a)
{
    if ((env->sse_status.float_exception_flags & float_flag_inexact) &&
        get_float_rounding_mode(&env->sse_status) == float_round_nearest_even) {
        float v = (float)(int32_t)a;
        uint32_t out;
        memcpy(&out, &v, 4);
        return out;
    }
    return int32_to_float32((int32_t)a, &env->sse_status);
}

static __attribute__((noinline, cold)) uint32_t sn_slow_trunc(CPUX86State *env, uint32_t a)
{
    return x86_float32_to_int32_round_to_zero(a, &env->sse_status);
}

uint32_t helper_sn_truncss(CPUX86State *env, uint32_t a)
{
    if ((env->sse_status.float_exception_flags & float_flag_inexact) &&
        ((a>>23)&255u)-1u<157u) {
        float v;memcpy(&v,&a,4);return (uint32_t)(int32_t)v;
    }
    return sn_slow_trunc(env, a);
}
"""

    # Comparison produces the complete flags value for the lazy flags machinery.
    def install_comparison():
        nonlocal decl, helpers
        decl += "DEF_HELPER_FLAGS_3(sn_comiss, TCG_CALL_NO_RWG, i32, env, i32, i32)\n"
        helpers += """uint32_t helper_sn_comiss(CPUX86State *env, uint32_t a, uint32_t b)
{
    uint32_t ma=a&0x7fffffff, mb=b&0x7fffffff;
    if ((!ma || ma>=0x800000) && (!mb || mb>=0x800000) &&
        ma<0x7f800000 && mb<0x7f800000) {
        float x,y;memcpy(&x,&a,4);memcpy(&y,&b,4);
        return x<y?CC_C:x==y?CC_Z:0;
    }
    return comis_eflags[float32_compare(a,b,&env->sse_status)+1];
}
"""
        p = w / "src/target/i386/tcg/emit.c.inc"
        k = "static void gen_VCOMI(DisasContext *s, X86DecodedInsn *decode)\n{"
        patch(
            p,
            k,
            k + """
    if (!(s->prefix & PREFIX_DATA)) {
        TCGv_i32 a=tcg_temp_new_i32(), b=tcg_temp_new_i32();
        tcg_gen_ld_i32(a,tcg_env,vector_reg_offset(&decode->op[1]));
        sn_rhs(s, decode, b);
        gen_helper_sn_comiss(a,tcg_env,a,b);
        tcg_gen_extu_i32_tl(cpu_cc_src,a);
        set_cc_op(s,CC_OP_EFLAGS);
        return;
    }""",
        )
        k = """    tcg_gen_qemu_ld_i32(tmp, s->A0, s->mem_index, MO_LEUL);
    tcg_gen_gvec_dup_imm(MO_64, decode->op[0].offset, vec_len, vec_len, 0);
    tcg_gen_st_i32(tmp, OP_PTR0, offsetof(ZMMReg, ZMM_L(0)));"""
        patch(
            p,
            k,
            """    tcg_gen_qemu_ld_i32(tmp, s->A0, s->mem_index, MO_LEUL);
    if (vec_len == 16) {
        sn_write_low(s, decode, tmp);
    } else {
        tcg_gen_gvec_dup_imm(MO_64, decode->op[0].offset, vec_len, vec_len, 0);
        tcg_gen_st_i32(tmp, OP_PTR0, offsetof(ZMMReg, ZMM_L(0)));
    }""",
        )
        k = """    tcg_gen_ld_i32(tmp, OP_PTR2, offsetof(ZMMReg, ZMM_L(0)));
    tcg_gen_qemu_st_i32(tmp, s->A0, s->mem_index, MO_LEUL);"""
        patch(
            p,
            k,
            k.replace(
                "OP_PTR2, offsetof(ZMMReg, ZMM_L(0))", "tcg_env, vector_reg_offset(&decode->op[2])"
            ),
        )
        # Only these pure register operations can be crossed by the paired memory order scan.
        k = "        if (!op || op->opc == INDEX_op_set_label) return NULL;"
        patch(
            w / "tuned-tcg.c",
            k,
            k + """
        if (op->opc == INDEX_op_call) {
            const char *n=tcg_call_info((TCGOp *)op)->name;
            if (n && !strncmp(n,"sn_",3) && (!strcmp(n,"sn_addss") ||
                !strcmp(n,"sn_mulss") || !strcmp(n,"sn_subss") || !strcmp(n,"sn_divss") ||
                !strcmp(n,"sn_truncss") || !strcmp(n,"sn_comiss") || !strcmp(n,"sn_dq2ss"))) continue;
        }""",
        )

    install_comparison()
    (w / "sn-value.h").write_text(decl, "utf8")
    inc = '#define HELPER_H "sn-value.h"\n#include "exec/helper-proto.h.inc"\n'

    k = '#include "src/target/i386/tcg/emit.c.inc"'
    patch(
        w / "tuned-x86.c",
        k,
        inc
        + '#include "exec/helper-gen.h.inc"\n#include "exec/helper-info.c.inc"\n#undef HELPER_H\n'
        + k,
    )
    p = w / "fpu_helper.c"
    p.write_text(p.read_text("utf8") + "\n" + inc + "#undef HELPER_H\n" + helpers, "utf8")
    p = w / "src/target/i386/tcg/emit.c.inc"
    k = """    if (fn) {
        fn(tcg_env, OP_PTR0, OP_PTR1, OP_PTR2);
    } else {
        gen_illegal_opcode(s);
    }
}

#define FP_SSE"""
    patch(
        p,
        k,
        """    if ((s->prefix & (PREFIX_REPZ | PREFIX_VEX)) == PREFIX_REPZ &&
        vector_reg_offset(&decode->op[0]) == vector_reg_offset(&decode->op[1])) {
        void (*scalar)(TCGv_i32, TCGv_ptr, TCGv_i32, TCGv_i32) = NULL;
"""
        + select
        + """        if (scalar) {
            TCGv_i32 x=tcg_temp_new_i32(), y=tcg_temp_new_i32();
            tcg_gen_ld_i32(x,tcg_env,vector_reg_offset(&decode->op[1]));
            sn_rhs(s, decode, y);
            scalar(x,tcg_env,x,y);
            tcg_gen_st_i32(x,tcg_env,vector_reg_offset(&decode->op[0]));
            return;
        }
    }
"""
        + k,
    )
    k = "        ss2si(out, tcg_env, OP_PTR2);"
    patch(
        p,
        k,
        """        if (ss2si == gen_helper_cvttss2si) {
            TCGv_i32 x=tcg_temp_new_i32();
            tcg_gen_ld_i32(x,tcg_env,vector_reg_offset(&decode->op[2]));
            gen_helper_sn_truncss(out,tcg_env,x);
        } else {
            ss2si(out, tcg_env, OP_PTR2);
        }""",
    )


def conversions(s):
    def add(key, body):
        nonlocal s

        s = once(s, key, key + "\n" + body)

    add(
        "void glue(helper_cvtdq2ps, SUFFIX)(CPUX86State *env, Reg *d, Reg *s)\n{",
        """#if defined(SN_PACKED_INT) && !defined(__FAST_MATH__)
    if ((env->sse_status.float_exception_flags & float_flag_inexact) &&
        get_float_rounding_mode(&env->sse_status)==float_round_nearest_even) {
        for (int k=0;k<(8 << SHIFT);k+=16) {
            int32x4_t v;
            memcpy(&v,(const uint8_t *)s+k,16);
            float32x4_t f=vcvtq_f32_s32(v);
            memcpy((uint8_t *)d+k,&f,16);
        }
        return;
    }
#endif""",
    )
    add(
        "int32_t helper_cvttss2si(CPUX86State *env, ZMMReg *s)\n{",
        """    uint32_t value=s->ZMM_S(0);
    if ((env->sse_status.float_exception_flags & float_flag_inexact) &&
        ((value>>23)&255u)-1u<157u) {
        float v;memcpy(&v,&value,4);return (int32_t)v;
    }""",
    )
    for name in ["float32_compare", "float32_compare_quiet"]:
        k = f"    ret = {name}(s0, s1, &env->sse_status);"
        s = once(
            s,
            k,
            """    uint32_t a=s0&0x7fffffff, b=s1&0x7fffffff;
    if ((!a || a>=0x800000) && (!b || b>=0x800000) &&
          a<0x7f800000 && b<0x7f800000) {
        float x,y;memcpy(&x,&s0,4);memcpy(&y,&s1,4);
        CC_SRC=x<y?CC_C:x==y?CC_Z:0;
        CC_OP=CC_OP_EFLAGS;return;
    }
""" + k,
        )
    for bits, lane in [(32, "S"), (64, "D")]:
        k = f"d->ZMM_{lane}(0) = F({bits}, v->ZMM_{lane}(0), s->ZMM_{lane}(0));"
        s = once(s, k, k + " if (d == v) return;")
    return s


def stage_fp(dest):
    header = dest / "ops_sse.h"
    text = header.read_text("utf8")
    for bits, lane in [(32, "S"), (64, "D")]:
        key = f"d->ZMM_{lane}(0) = F({bits}, v->ZMM_{lane}(0), s->ZMM_{lane}(0));"
        text = once(
            text,
            key,
            f"if (!sn_scalar{bits}(&env->sse_status, &d->ZMM_{lane}(0), v->ZMM_{lane}(0), s->ZMM_{lane}(0), SN_FP_ ## name)) "
            + key,
        )
    header.write_text(conversions(text), "utf8")
    path = dest / "fpu_helper.c"
    key = '#include "sanaka-packed.c.inc"'
    path.write_text(once(path.read_text("utf8"), key, key + '\n#include "scalar-fp.c.inc"'), "utf8")
    stage_scalar(dest)
    from scalar_jit import install_scalar_jit
    install_scalar_jit(dest)
