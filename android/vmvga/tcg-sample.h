/* SPDX-License-Identifier: LGPL-2.1-or-later */
#ifndef SANAKA_TCG_SAMPLE_H
#define SANAKA_TCG_SAMPLE_H
typedef struct SnTimes {
    uint64_t blocks, samples, start, last, stamp[7], sum[7];
    bool active;
} SnTimes;
extern __thread SnTimes sn_times;

static inline uint64_t sn_clock(void)
{
    struct timespec t;
    clock_gettime(CLOCK_THREAD_CPUTIME_ID, &t);
    return (uint64_t)t.tv_sec * 1000000000 + t.tv_nsec;
}

static inline void sn_begin(void)
{
    SnTimes *t = &sn_times;
    t->active = !(t->blocks++ & 63);
    if (t->active) {
        t->last = sn_clock();
        if (!t->start) {
            t->start = t->last;
        }
    }
}

static inline void sn_mark(unsigned part)
{
    if (sn_times.active) {
        uint64_t now = sn_clock();
        sn_times.stamp[part] = now - sn_times.last;
        sn_times.last = now;
    }
}

static inline void sn_end(int cpu)
{
    SnTimes *t = &sn_times;
    if (!t->active) {
        return;
    }
    sn_mark(6);
    for (int i = 0; i < 7; i++) {
        t->sum[i] += t->stamp[i];
    }
    if (!(++t->samples & 255)) {
        fprintf(stderr, "TCG_SAMPLE cpu=%d n=%" PRIu64 " clock_ms=%" PRIu64
                " mean_ns=%" PRIu64 ",%" PRIu64 ",%" PRIu64 ",%" PRIu64
                ",%" PRIu64 ",%" PRIu64 ",%" PRIu64 "\n", cpu, t->samples,
                (t->last-t->start)/1000000, t->sum[0]/t->samples,
                t->sum[1]/t->samples, t->sum[2]/t->samples, t->sum[3]/t->samples,
                t->sum[4]/t->samples, t->sum[5]/t->samples, t->sum[6]/t->samples);
    }
}
#endif
