/* Android QEMU only. Control stays inside this VM process. */
#include <dirent.h>
#include <pthread.h>
#include <sched.h>
#include <sys/un.h>
// -1 suspends hints during thermal throttling. 0 keeps the session alive.
int sanaka_hint_minutes = 5;

static bool sn_parse_cpus(char *list, cpu_set_t *set)
{
    CPU_ZERO(set);
    for (char *p = list, *end; *p; p = end + 1) {
        if (*p < '0' || *p > '9') return false;
        unsigned long id = strtoul(p, &end, 10);
        if (id >= CPU_SETSIZE || (*end && *end != ',')) return false;
        CPU_SET(id, set);
        if (!*end) break;
    }
    return CPU_COUNT(set) != 0;
}

/* The controller does no guest work and keeps the OS's original cpuset.
 * New workers inherit their creator's mask. Verify existing threads too. */
static int sn_apply_cpus(cpu_set_t *wanted, cpu_set_t *actual, int peak)
{
    cpu_set_t io = *wanted;
    if (peak >= 0 && peak < CPU_SETSIZE && CPU_COUNT(wanted) >= 4) CPU_CLR(peak, &io);
    DIR *tasks = opendir("/proc/self/task");
    if (!tasks) return -1;
    struct dirent *entry;
    int count = 0, failed = 0;
    while ((entry = readdir(tasks))) {
        int tid = atoi(entry->d_name);
        cpu_set_t check;
        if (tid <= 0 || tid == gettid()) continue;
        /* Keep the unique peak available to TCG. Only constrain the main I/O
         * loop, never newly discovered vCPUs, GPU threads or manual masks. */
        cpu_set_t *target = tid == getpid() ? &io : wanted;
        if (sched_getaffinity(tid, sizeof(check), &check) ||
            (!CPU_EQUAL(&check, target) &&
             (sched_setaffinity(tid, sizeof(*target), target) ||
              sched_getaffinity(tid, sizeof(check), &check)))) {
            if (errno != ESRCH) failed++;
            continue;
        }
        if (!CPU_EQUAL(target, &check)) failed++;
        if (!count) *actual = check;
        else CPU_OR(actual, actual, &check);
        count++;
    }
    closedir(tasks);
    return failed || !count ? -1 : count;
}

static void *sn_core_loop(void *arg)
{
    int server = GPOINTER_TO_INT(arg);
    for (;;) {
        int fd = accept4(server, NULL, NULL, SOCK_CLOEXEC);
        if (fd < 0) {
            if (errno == EINTR) continue;
            break;
        }
        struct ucred peer;
        socklen_t length = sizeof(peer);
        if (getsockopt(fd, SOL_SOCKET, SO_PEERCRED, &peer, &length) || peer.uid != getuid()) {
            close(fd);
            continue;
        }
        struct timeval timeout = { .tv_sec = 2 };
        setsockopt(fd, SOL_SOCKET, SO_RCVTIMEO, &timeout, sizeof(timeout));
        char line[8192];
        size_t n = 0;
        while (n < sizeof(line) - 1) {
            ssize_t r = read(fd, line + n, sizeof(line) - 1 - n);
            if (r <= 0) break;
            n += r;
            if (line[n-1] == '\n') break;
        }
        cpu_set_t wanted, actual;
        int threads = -1;
        if (n && line[n-1] == '\n') {
            line[n-1] = 0;
            char *policy = strchr(line, ':');
            if (policy) {
                *policy++ = 0;
                int minutes = atoi(policy);
                if (minutes >= -1 && minutes <= 60) {
                    qatomic_set(&sanaka_hint_minutes, minutes);
                }
            }
            char *suffix = strchr(line, '/');
            int peak = -1;
            if (suffix) {
                *suffix++ = 0;
                cpu_set_t single;
                if (sn_parse_cpus(suffix, &single) && CPU_COUNT(&single) == 1) peak = atoi(suffix);
            }
            if (sn_parse_cpus(line, &wanted)) {
                threads = sn_apply_cpus(&wanted, &actual, peak);
                if (threads < 0 && !sched_getaffinity(0, sizeof(wanted), &wanted)) {
                    sn_apply_cpus(&wanted, &actual, -1);
                }
            }
        }
        int pos = snprintf(line, sizeof(line), "%d", threads);
        if (threads > 0) {
            for (int i = 0; i < CPU_SETSIZE; i++) {
                if (CPU_ISSET(i, &actual)) pos += snprintf(line+pos, sizeof(line)-pos, ",%d", i);
            }
        }
        line[pos++] = '\n';
        send(fd, line, pos, MSG_NOSIGNAL);
        close(fd);
    }
    close(server);
    return NULL;
}

static void sn_core_start(void)
{
    const char *path = getenv("SANAKA_CORE_SOCKET");
    struct sockaddr_un addr = { .sun_family = AF_UNIX };
    if (!path || !*path || strlen(path) >= sizeof(addr.sun_path)) return;
    /* Abstract socket, random per launch, automatically removed on exit. */
    memcpy(addr.sun_path + 1, path, strlen(path));
    socklen_t length = offsetof(struct sockaddr_un, sun_path) + 1 + strlen(path);
    int fd = socket(AF_UNIX, SOCK_STREAM | SOCK_CLOEXEC, 0);
    pthread_t worker;
    if (fd < 0) return;
    if (bind(fd, (struct sockaddr *)&addr, length) || listen(fd, 3) ||
        pthread_create(&worker, NULL, sn_core_loop, GINT_TO_POINTER(fd))) {
        close(fd);
        return;
    }
    pthread_detach(worker);
    const char *initial = getenv("SANAKA_CORE_LIST");
    cpu_set_t mask;
    if (initial && sn_parse_cpus((char *)initial, &mask)) {
        sched_setaffinity(0, sizeof(mask), &mask);
    }
}
