/* SPDX-License-Identifier: LGPL-2.1-or-later
 * Android CLI lab only. Sample the current vCPU's *host* PC every 2 ms of
 * thread CPU time. Only report offsets within this executable, never guest
 * memory or process addresses. No allocation, symbolization or I/O in handler. */
#include <dlfcn.h>
#include <ucontext.h>
#include "qemu/notify.h"

typedef struct SnSampler {
    Notifier cleanup;
    timer_t timer;
    unsigned ticks;
    int cpu;
    volatile sig_atomic_t count;
    volatile sig_atomic_t offsets[1024];
} SnSampler;
static __thread SnSampler sn_sampler;
static uintptr_t sn_image_base;

static void sn_sample_pc(int n, siginfo_t *info, void *ctx)
{
    SnSampler *s = &sn_sampler;
    unsigned i = s->count;
    if (i < ARRAY_SIZE(s->offsets)) {
        uintptr_t off = ((ucontext_t *)ctx)->uc_mcontext.pc - sn_image_base;
        s->offsets[i] = off < 32 * 1024 * 1024 ? off : 0;
        s->count = i + 1;
    }
}

static void sn_flush_samples(SnSampler *s)
{
    sig_atomic_t offsets[1024];
    char buf[1024 * 9 + 1];
    int count = s->count, len = 0;
    for (int i = 0; i < count; i++) {
        offsets[i] = s->offsets[i];
    }
    s->count = 0;
    for (int i = 0; i < count; i++) {
        len += snprintf(buf + len, sizeof(buf) - len, " %x", (unsigned)offsets[i]);
    }
    if (len) {
        fprintf(stderr, "TCG_PC %d%s\n", s->cpu, buf);
    }
}

static void sn_sample_cleanup(Notifier *n, void *opaque)
{
    SnSampler *s = container_of(n, SnSampler, cleanup);
    timer_delete(s->timer);
    sn_flush_samples(s);
}

static void sn_poll_samples(int cpu)
{
    static gsize ready;
    SnSampler *s = &sn_sampler;
    if (s->ticks++ == 0) {
        if (g_once_init_enter(&ready)) {
            Dl_info d;
            struct sigaction act = { .sa_sigaction = sn_sample_pc,
                                     .sa_flags = SA_RESTART | SA_SIGINFO };
            sigemptyset(&act.sa_mask);
            if (!dladdr((void *)sn_sample_pc, &d) || sigaction(SIGPROF, &act, NULL)) {
                abort();
            }
            sn_image_base = (uintptr_t)d.dli_fbase;
            g_once_init_leave(&ready, 1);
        }
        sigset_t mask;
        struct sigevent ev = { .sigev_notify = SIGEV_THREAD_ID,
                               .sigev_signo = SIGPROF, .sigev_notify_thread_id = gettid() };
        struct itimerspec t = { .it_interval.tv_nsec = 2000000, .it_value.tv_nsec = 2000000 };
        sigemptyset(&mask);
        sigaddset(&mask, SIGPROF);
        s->cpu = cpu;
        if (pthread_sigmask(SIG_UNBLOCK, &mask, NULL) ||
            timer_create(CLOCK_THREAD_CPUTIME_ID, &ev, &s->timer) ||
            timer_settime(s->timer, 0, &t, NULL)) {
            perror("TCG_PC timer");
            return;
        }
        s->cleanup.notify = sn_sample_cleanup;
        qemu_thread_atexit_add(&s->cleanup);
    } else if (s->count >= 512) {
        sn_flush_samples(s);
    }
}
