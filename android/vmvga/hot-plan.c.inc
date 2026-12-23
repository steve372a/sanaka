/* SPDX-License-Identifier: LGPL-2.1-or-later
 * Publish candidate fingerprints, never TB pointers, guest
 * memory or mutable CPU state. A collision only changes optimization priority.
 * The vCPU revalidates the current mapping and compiles via normal tb_lookup.
 */
#include <pthread.h>
#include <sys/resource.h>
#define SN_SLOTS 8192
static uint64_t sn_pending[SN_SLOTS], sn_promote[SN_SLOTS];
#ifdef SN_DIRTY_PLAN
/* One producer bit per hint. The planner exchanges a word before draining
 * it, so a concurrent publication is either consumed here or next tick. */
static uint64_t sn_dirty[SN_SLOTS / 64];
#endif
#define SN_DEEP 0x00200000u
// Only blocks ending in a joinable short jump can benefit from a new tier.
// An overwritten hint only affects optimization priority, never dispatch.
uint64_t sn_eligible[32768];
void sn_candidate(uint64_t pc);
void sn_candidate(uint64_t pc)
{
    qatomic_set(&sn_eligible[(pc^(pc>>15))&32767],pc+1);
}
extern unsigned sn_fused_mul, sn_fused_shift, sn_fused_mov;
static unsigned sn_loaded, sn_reused, sn_chain, sn_tier2, sn_saved;
static uint64_t sn_history[SN_SLOTS];
static const char *sn_path;
static unsigned sn_slot(uint64_t key)
{
    return (key ^ (key >> 12) ^ (key >> 24)) & (SN_SLOTS - 1);
}
/* A versioned priority hint only. No code or addresses from another process
 * are ever executed. QEMU always re-translates and validates the live pages. */
static void sn_restore(void)
{
    if(!sn_path || !*sn_path)return;
    FILE *f=fopen(sn_path,"rb");
    if(!f)return;
    char tag[8];
    bool ok=fread(tag,1,8,f)==8 && !memcmp(tag,"SNHOT002",8) &&
        fread(sn_history,sizeof(sn_history),1,f)==1 && fgetc(f)==EOF;
    fclose(f);
    for(unsigned i=0;i<SN_SLOTS;i++) {
        if(!ok || sn_slot(sn_history[i])!=i)sn_history[i]=0;
        if(sn_history[i])sn_loaded++;
    }
}
static void sn_save(void)
{
    if(!sn_path || !*sn_path)return;
    uint64_t *snapshot=g_new0(uint64_t,SN_SLOTS);
    for(unsigned i=0;i<SN_SLOTS;i++)snapshot[i]=qatomic_read(&sn_promote[i]);
    char *tmp=g_strdup_printf("%s.%d.tmp",sn_path,getpid());
    FILE *f=fopen(tmp,"wb");
    if(f){
        bool ok=fwrite("SNHOT002",1,8,f)==8 && fwrite(snapshot,sizeof(sn_history),1,f)==1;
        if(fclose(f)==0 && ok && !rename(tmp,sn_path))qatomic_inc(&sn_saved);
        else unlink(tmp);
    }
    g_free(tmp);g_free(snapshot);
}
static unsigned sn_candidates, sn_promotions, sn_joins;
static bool sn_enabled;
/* Optional two-vCPU diagnostic. Count entries into the code generator while
 * the other vCPU is inside generated code. Never read another CPUState. */
static bool sn_measure;
static struct { unsigned executing, generates, concurrent; } QEMU_ALIGNED(64) sn_phase[2];

static inline void sn_running(int id, unsigned value)
{
    if (sn_measure && (unsigned)id < 2) {
        qatomic_set(&sn_phase[id].executing, value);
    }
}

static inline void sn_compiling(int id)
{
    if (sn_measure && (unsigned)id < 2) {
        qatomic_inc(&sn_phase[id].generates);
        if (qatomic_read(&sn_phase[id ^ 1].executing)) {
            qatomic_inc(&sn_phase[id].concurrent);
        }
    }
}

static void *sn_plan(void *unused)
{
    uint64_t previous[SN_SLOTS] = {0};
    unsigned tick=0, written=0;
    setpriority(PRIO_PROCESS, 0, 5);
    for (;;) {
        g_usleep(40000);
        if(++tick==125){
            tick=0;
            unsigned n=qatomic_read(&sn_promotions);
            if(written!=n){sn_save();written=n;}
        }
#ifdef SN_DIRTY_PLAN
        for (unsigned w = 0; w < ARRAY_SIZE(sn_dirty); ++w) {
            if (!qatomic_read(&sn_dirty[w])) continue;
            uint64_t bits = qatomic_xchg(&sn_dirty[w], 0);
            while (bits) {
                unsigned i = 64 * w + ctz64(bits);
                bits &= bits - 1;
                uint64_t key = qatomic_xchg(&sn_pending[i], 0);
                if (!key) continue;
                if (key == previous[i] && key != qatomic_read(&sn_promote[i])) {
                    qatomic_set(&sn_promote[i], key);
                    qatomic_inc(&sn_promotions);
                }
                previous[i] = key;
            }
        }
#else
        for (unsigned i = 0; i < SN_SLOTS; i++) {
            if (!qatomic_read(&sn_pending[i])) {
                continue;
            }
            uint64_t key = qatomic_xchg(&sn_pending[i], 0);
            if (key == previous[i] && key != qatomic_read(&sn_promote[i])) {
                qatomic_set(&sn_promote[i], key);
                qatomic_inc(&sn_promotions);
            }
            previous[i] = key;
        }
#endif
    }
    return NULL;
}

static void __attribute__((constructor)) sn_heat_start(void)
{
    pthread_t planner;
    sn_path=getenv("SANAKA_HOT_FILE");
    sn_restore();
    sn_measure = g_strcmp0(getenv("SANAKA_JIT_OVERLAP"), "1") == 0;
    if (g_strcmp0(getenv("SANAKA_HOT_TB"), "1") == 0 &&
        pthread_create(&planner, NULL, sn_plan, NULL) == 0) {
        pthread_detach(planner);
        sn_enabled = true;
    }
}

void sn_trace_join(void);
void sn_heat_stats(GString *buf);
void sn_select_trace(TCGTBCPUState *s);
void sn_trace_join(void) { qatomic_inc(&sn_joins); }
void sn_heat_stats(GString *buf)
{
    g_string_append_printf(buf,"Fusion madd %u shift %u move %u second %u protected %u\n",
        qatomic_read(&sn_fused_mul),qatomic_read(&sn_fused_shift),qatomic_read(&sn_fused_mov),
        qatomic_read(&sn_second),qatomic_read(&sn_protected));
    g_string_append_printf(buf,"Profile loaded %u reused %u saved %u chain %u deep %u\n",
        sn_loaded,qatomic_read(&sn_reused),qatomic_read(&sn_saved),qatomic_read(&sn_chain),qatomic_read(&sn_tier2));
    if (sn_measure) {
        for (int i = 0; i < 2; i++) {
            g_string_append_printf(buf, "CPU %d TB generation entries %u concurrent %u\n",
                i, qatomic_read(&sn_phase[i].generates), qatomic_read(&sn_phase[i].concurrent));
        }
    }
    g_string_append_printf(buf, "Hot samples %u promotions %u JMP joins %u\n",
        qatomic_read(&sn_candidates), qatomic_read(&sn_promotions), qatomic_read(&sn_joins));
}
void sn_select_trace(TCGTBCPUState *s)
{
    typedef struct { uint64_t key; unsigned hits; bool deep; } Heat;
    static __thread Heat heat[SN_SLOTS];
    if (!sn_enabled || qatomic_read(&sn_eligible[(s->pc^(s->pc>>15))&32767])!=s->pc+1 ||
        (s->cflags & ~(CF_PCREL | CF_PARALLEL | CF_CLUSTER_MASK))) {
        return;
    }
    uint64_t key = s->pc ^ ((uint64_t)s->flags << 32) ^ (s->cs_base * 17ull);
    key ^= key >> 33; key *= 0xff51afd7ed558ccdULL; key ^= key >> 33;
    unsigned slot = sn_slot(key);
    Heat *h = &heat[slot];
    if (h->key != key) {
        *h = (Heat){key, 1, false};
    } else if (++h->hits >= 16) {
        if(h->hits==16 && sn_history[slot]==key){
            h->deep=true;
            qatomic_set(&sn_promote[slot],key);
            qatomic_inc(&sn_reused);
        }
        if(h->deep || (h->hits>=512 && qatomic_read(&sn_promote[slot])==key)){
            if(!h->deep)qatomic_inc(&sn_tier2);
            h->deep=true;
            s->cflags|=CF_SANAKA_TRACE|SN_DEEP;
        } else if(h->hits>=128){
            s->cflags|=CF_SANAKA_TRACE;
        }
        if(!h->deep && !(h->hits & 127)) {
            qatomic_set(&sn_pending[slot], key);
#ifdef SN_DIRTY_PLAN
            qatomic_or(&sn_dirty[slot / 64], UINT64_C(1) << (slot % 64));
#endif
            qatomic_inc(&sn_candidates);
        }
    }
}
static void sn_chain_sample(CPUState *cpu, TranslationBlock *tb)
{
    // On interrupt the last TB has not started. Its current guest PC is
    // available after synchronize_from_tb even with position-relative code.
    TCGTBCPUState sample={.pc=cpu->cc->get_pc(cpu),.cs_base=tb->cs_base,.flags=tb->flags,
        .cflags=tb_cflags(tb)&~(CF_SANAKA_TRACE|SN_DEEP)};
    sn_select_trace(&sample);
    qatomic_inc(&sn_chain);
}
