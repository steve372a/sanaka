/* SPDX-License-Identifier: GPL-2.0-or-later */
#include "qemu/osdep.h"
#include "qapi/error.h"
#include "monitor/monitor.h"
#include "../monitor/monitor-internal.h"

int monitor_fdset_dup_fd_add(int64_t id, int flags, Error **errp)
{
    /* Only an explicit source image. Never create or truncate through fdset. */
    int fd = 64;
    int mode = fcntl(fd, F_GETFL);
    if (id != 64 || !getenv("SANAKA_DOCUMENT") || mode < 0 ||
        (flags & (O_CREAT | O_TRUNC | O_EXCL)) ||
        ((flags & O_ACCMODE) != (mode & O_ACCMODE))) {
        error_setg(errp, "Invalid document descriptor");
        errno = EACCES;
        return -1;
    }
    return qemu_dup_flags(fd, flags);
}
void monitor_fdset_dup_fd_remove(int dupfd) {}
void monitor_fdsets_cleanup(void) {}
