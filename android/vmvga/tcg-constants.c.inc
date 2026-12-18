/* SPDX-License-Identifier: MIT
 * The system translator owns one TCG context per thread. Rebuild the index
 * for every TB, including retries after translation overflow. Entries use
 * index + 1, so a zeroed head is empty and collisions never evict a temp. */
static __thread struct {
    uint16_t head[128];
    uint16_t next[TCG_MAX_TEMPS];
} sn_const;

static TCGTemp *tcg_temp_alloc(TCGContext *s);

static inline TCGTemp *sn_constant(TCGContext *s, TCGType type, int64_t val)
{
    QEMU_BUILD_BUG_ON(TCG_MAX_TEMPS > UINT16_MAX);
    uint64_t v = val;
    unsigned h = (v ^ (v >> 7) ^ (v >> 32) ^ (type * 53u)) & 127;
    for (unsigned link = sn_const.head[h]; link; link = sn_const.next[link - 1]) {
        TCGTemp *ts = &s->temps[link - 1];
        if (ts->type == type && ts->val == val) {
            return ts;
        }
    }
    TCGTemp *ts = tcg_temp_alloc(s);
    ts->base_type = ts->type = type;
    ts->kind = TEMP_CONST;
    ts->temp_allocated = 1;
    ts->val = val;
    unsigned i = ts - s->temps;
    sn_const.next[i] = sn_const.head[h];
    sn_const.head[h] = i + 1;
    return ts;
}
