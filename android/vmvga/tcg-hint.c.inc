/* SPDX-License-Identifier: LGPL-2.1-or-later
 * Isolated experiment. Report measured vCPU work in 60 Hz intervals, excluding
 * waits in the main loop. Never change Android power mode or boost idle time. */
#include <dlfcn.h>
#include "qemu/notify.h"

typedef struct APerformanceHintManager APerformanceHintManager;
typedef struct APerformanceHintSession APerformanceHintSession;

typedef struct SnHint {
    Notifier cleanup;
    void *lib;
    APerformanceHintSession *session;
    int (*report)(APerformanceHintSession *, int64_t);
    void (*close)(APerformanceHintSession *);
    int64_t until, window, busy;
    unsigned sent;
    bool initialized;
} SnHint;

static __thread SnHint sn_hint;

static void sn_hint_stop(Notifier *n, void *unused)
{
    SnHint *h = container_of(n, SnHint, cleanup);
    if (h->session) {
        h->close(h->session);
        h->session = NULL;
        fprintf(stderr, "Sanaka hint reports=%u\n", h->sent);
    }
    if (h->lib) {
        dlclose(h->lib);
        h->lib = NULL;
    }
}

static void sn_hint_init(SnHint *h)
{
    APerformanceHintManager *(*manager)(void);
    APerformanceHintSession *(*create)(APerformanceHintManager *, const int32_t *,
                                       size_t, int64_t);
    int32_t tid = gettid();
    APerformanceHintManager *mgr;
    h->initialized = true;
    h->lib = dlopen("libandroid.so", RTLD_NOW | RTLD_LOCAL);
    if (h->lib) {
        manager = dlsym(h->lib, "APerformanceHint_getManager");
        create = dlsym(h->lib, "APerformanceHint_createSession");
        h->report = dlsym(h->lib, "APerformanceHint_reportActualWorkDuration");
        h->close = dlsym(h->lib, "APerformanceHint_closeSession");
        if (manager && create && h->report && h->close && (mgr = manager())) {
            h->session = create(mgr, &tid, 1, 1000000000 / 60);
        }
    }
    fprintf(stderr, "Sanaka hint tid=%d active=%d\n", tid, h->session != NULL);
    if (!h->session) {
        sn_hint_stop(&h->cleanup, NULL);
        return;
    }
    h->cleanup.notify = sn_hint_stop;
    qemu_thread_atexit_add(&h->cleanup);
    h->window = g_get_monotonic_time();
    h->until = h->window + 60 * G_USEC_PER_SEC;
}

static inline int64_t sn_hint_begin(void)
{
    if (!sn_hint.initialized) {
        sn_hint_init(&sn_hint);
    }
    return sn_hint.session ? g_get_monotonic_time() : 0;
}

static inline void sn_hint_finish(int64_t start)
{
    SnHint *h = &sn_hint;
    int64_t now = g_get_monotonic_time();
    if (start - h->window > 50000) {
        h->window = start;
        h->busy = 0;
    }
    h->busy += now - start;
    if (now - h->window < G_USEC_PER_SEC / 60 || !h->busy) {
        return;
    }
    if (now >= h->until || h->report(h->session, h->busy * 1000)) {
        qemu_thread_atexit_remove(&h->cleanup);
        sn_hint_stop(&h->cleanup, NULL);
        return;
    }
    h->sent++;
    h->window = now;
    h->busy = 0;
}
