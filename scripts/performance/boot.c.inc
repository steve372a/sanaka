/* SPDX-License-Identifier: LGPL-2.1-or-later
 * Included by block-backend.c. Only the main AioContext touches this state.
 * All reads go through the live block graph. Hints never serve guest data. */
#include "qemu/bswap.h"
#include "qemu/aio-wait.h"

#define SN_UNIT 65536u
#define SN_MAX 4096u
#define SN_SCAN (48u * 1024 * 1024)
typedef struct SnBoot {
    BlockBackend *blk;
    Coroutine *worker;
    int64_t size, deadline, learn_until;
    const char *path;
    uint64_t tag, bytes, next_yield;
    uint32_t learned[SN_MAX], prior[SN_MAX];
    unsigned count, replay, hits, files;
    GHashTable *seen, *warm;
    bool stop, log;
} SnBoot;
static SnBoot sn;

void sanaka_boot_start(void);
void sanaka_boot_stop(void);

static void coroutine_fn sn_observe(BlockBackend *blk, uint64_t off, uint64_t len)
{
    if (sn.stop || sn.worker == qemu_coroutine_self() ||
        !len || sn.count == SN_MAX || g_get_monotonic_time() > sn.learn_until) {
        return;
    }
    uint64_t end = (off + len - 1) / SN_UNIT;
    for (uint64_t n = off / SN_UNIT; n <= end && n < UINT32_MAX && sn.count < SN_MAX; n++) {
        gpointer key = GUINT_TO_POINTER((unsigned)n + 1);
        if (g_hash_table_add(sn.seen, key)) {
            sn.learned[sn.count++] = n;
            sn.hits += g_hash_table_contains(sn.warm, key);
        }
    }
}

static bool coroutine_fn sn_read(uint64_t off, unsigned len, void *buf)
{
    if (sn.bytes >= sn.next_yield) {
        sn.next_yield = sn.bytes + 1024 * 1024;
        qemu_co_sleep_ns(QEMU_CLOCK_REALTIME, 100000);
    }
    if (sn.stop || g_get_monotonic_time() >= sn.deadline ||
        off >= sn.size || len > sn.size - off ||
        sn.bytes + len > (sn.replay ? 256u : 80u) * 1024 * 1024) {
        return false;
    }
    if (blk_co_pread(sn.blk, off, len, buf, 0) < 0) {
        return false;
    }
    sn.bytes += len;
    return true;
}

static bool coroutine_fn sn_warm(uint64_t off, uint64_t length, uint8_t *buf)
{
    if (!length || off >= sn.size || length > sn.size - off) {
        return false;
    }
    uint64_t last = (off + length - 1) / SN_UNIT;
    for (uint64_t n = off / SN_UNIT; n <= last && n < UINT32_MAX; ) {
        gpointer key = GUINT_TO_POINTER((unsigned)n + 1);
        if (g_hash_table_contains(sn.warm, key)) {
            n++;
            continue;
        }
        unsigned units = MIN(8, last - n + 1);
        uint64_t pos = n * SN_UNIT;
        if (!sn_read(pos, MIN(sn.size - pos, units * SN_UNIT), buf)) {
            return false;
        }
        for (unsigned j = 0; j < units; j++, n++) {
            g_hash_table_add(sn.warm, GUINT_TO_POINTER((unsigned)n + 1));
        }
    }
    return true;
}

/* Little-endian NTFS runlist. Refuse sparse, compressed or out-of-range runs.
 * The first MFT extent is sufficient for a bounded scan. Never mount the FS. */
static uint64_t sn_uint(const uint8_t *p, unsigned n)
{
    uint64_t v = 0;
    while (n) {
        v = (v << 8) | p[--n];
    }
    return v;
}

static bool sn_target(const uint8_t *p, unsigned len)
{
    static const char *const names[] = {
        "bootmgr", "bcd", "winload.exe", "winload.efi", "ntoskrnl.exe", "hal.dll",
        "system", "software", "ntdll.dll", "kernel32.dll", "kernelbase.dll",
        "user32.dll", "gdi32.dll", "ole32.dll", "advapi32.dll", "shell32.dll",
        "smss.exe", "csrss.exe", "services.exe", "wininit.exe", "winlogon.exe",
        "lsass.exe", "explorer.exe", "svchost.exe", "dwm.exe", "ntfs.sys",
        "classpnp.sys", "disk.sys", "acpi.sys", "pci.sys", "storport.sys",
        "msahci.sys", "ataport.sys", "lsi_sas.sys", "fltmgr.sys", "ci.dll",
        "ntldr", "ntdetect.com", "boot.ini", "bootmgfw.efi", "win32k.sys"
    };
    char name[32];
    if (!len || len >= sizeof(name)) {
        return false;
    }
    for (unsigned i = 0; i < len; i++) {
        unsigned c = lduw_le_p(p + 2*i);
        if (!c || c > 127) {
            return false;
        }
        name[i] = g_ascii_tolower(c);
    }
    name[len] = 0;
    for (unsigned i = 0; i < G_N_ELEMENTS(names); i++) {
        if (!strcmp(name, names[i])) {
            return true;
        }
    }
    return false;
}

static bool sn_record(uint8_t *r, unsigned size, unsigned sector, bool mft,
                      uint8_t **runs, uint8_t **end)
{
    if (memcmp(r, "FILE", 4) || (lduw_le_p(r+22) & 3) != 1) {
        return false;
    }
    unsigned usa = lduw_le_p(r+4), count = lduw_le_p(r+6);
    if (count != size / sector + 1 || usa < 8 || usa + count*2 > size) {
        return false;
    }
    for (unsigned i = 1; i < count; i++) {
        if (lduw_le_p(r+i*sector-2) != lduw_le_p(r+usa)) {
            return false;
        }
        stw_le_p(r+i*sector-2, lduw_le_p(r+usa+i*2));
    }
    bool match = mft;
    unsigned used = ldl_le_p(r+24);
    if (used > size) {
        return false;
    }
    for (unsigned i = lduw_le_p(r+20); i >= 40 && i+24 <= used; ) {
        uint8_t *a = r+i;
        unsigned type = ldl_le_p(a), n = ldl_le_p(a+4);
        if (n < 24 || n > used-i) {
            break;
        }
        if (type == 0x30 && !a[8]) {
            unsigned v = lduw_le_p(a+20);
            if (v >= 24 && v+66 <= n && v+66+2*a[v+64] <= n) {
                match |= sn_target(a+v+66, a[v+64]);
            }
        } else if (match && type == 0x80 && a[8] == 1 && !a[9] && n >= 64 &&
                   !lduw_le_p(a+12) && !ldq_le_p(a+16)) {
            unsigned v = lduw_le_p(a+32);
            if (v >= 64 && v < n) {
                *runs = a+v;
                *end = a+n;
                return true;
            }
        }
        i += n;
    }
    return false;
}

static bool sn_run(uint8_t **p, uint8_t *end, int64_t *cluster, uint64_t *len,
                   uint64_t limit)
{
    if (*p >= end) {
        return false;
    }
    unsigned n = **p & 15, m = **p >> 4;
    (*p)++;
    if (!n || !m || n > 7 || m > 7 || end - *p < n+m) {
        return false;
    }
    *len = sn_uint(*p, n);
    int64_t delta = sn_uint(*p+n, m);
    if ((*p)[n+m-1] & 128) {
        delta -= INT64_C(1) << (m*8);
    }
    *p += n+m;
    *cluster += delta;
    return *len && *cluster >= 0 && *cluster < limit && *len <= limit - *cluster;
}

static void coroutine_fn sn_ntfs(uint64_t base, uint8_t *buf, uint8_t *batch)
{
    if (!sn_read(base, 512, buf) || memcmp(buf+3, "NTFS    ", 8)) {
        return;
    }
    unsigned sector = lduw_le_p(buf+11), unit = sector * buf[13];
    int code = (int8_t)buf[64];
    if ((sector != 512 && sector != 4096) || !unit || unit > 65536 ||
        (unit & (unit-1)) || code < -12 || code > 8) {
        return;
    }
    unsigned size = code < 0 ? 1u << -code : unit * code;
    uint64_t limit = MIN((sn.size-base)/unit, ldq_le_p(buf+40)/buf[13]);
    uint64_t mft = ldq_le_p(buf+48), len;
    uint8_t *p, *end;
    int64_t lcn = 0;
    if (size < sector || size > 4096 || (size & (size-1)) || mft >= limit ||
        !sn_read(base+mft*unit, size, buf) || !sn_record(buf,size,sector,true,&p,&end) ||
        !sn_run(&p,end,&lcn,&len,limit) || lcn != mft) {
        return;
    }
    unsigned scan = MIN(len*unit, SN_SCAN);
    for (unsigned at = 0; at+size <= scan; ) {
        unsigned n = MIN(scan-at, 256*1024);
        if (!sn_read(base+mft*unit+at,n,batch)) {
            return;
        }
        at += n;
        for (unsigned i = 0; i+size <= n; i += size) {
            if (!sn_record(batch+i,size,sector,false,&p,&end)) {
                continue;
            }
            sn.files++;
            lcn = 0;
            uint64_t budget = 512 * 1024;
            while (budget && sn_run(&p,end,&lcn,&len,limit)) {
                unsigned bytes = MIN(budget, len*unit);
                if (!sn_warm(base+lcn*unit,bytes,buf)) {
                    return;
                }
                budget -= bytes;
            }
        }
    }
}

static void coroutine_fn sn_prefetch(void *opaque)
{
    g_autofree uint8_t *buf = g_malloc(8*SN_UNIT);
    g_autofree uint8_t *batch = g_malloc(256*1024);
    uint8_t table[512];
    sn.size = blk_co_getlength(sn.blk);
    if (sn.size < 1048576 || !sn_read(0,512,table)) {
        goto done;
    }
    sn.tag = sn.size;
    for (unsigned i = 0; i < 512; i++) {
        sn.tag = (sn.tag ^ table[i]) * UINT64_C(1099511628211);
    }
    if (sn.path && *sn.path) {
        g_autoptr(GMappedFile) f = g_mapped_file_new(sn.path, false, NULL);
        if (f && g_mapped_file_get_length(f) >= 16 &&
            g_mapped_file_get_length(f) <= sizeof(sn.prior)+16) {
            const uint8_t *d = (uint8_t *)g_mapped_file_get_contents(f);
            if (!memcmp(d,"SNKBOOT1",8) && ldq_le_p(d+8) == sn.tag) {
                sn.replay = (g_mapped_file_get_length(f)-16)/4;
                memcpy(sn.prior, d+16, sn.replay*4);
            }
        }
    }
    for (unsigned i = 0; i < sn.replay; ) {
        uint64_t first = sn.prior[i++], n = 1;
        while (i < sn.replay && sn.prior[i] == first+n && n < 8) {
            i++;
            n++;
        }
        if (!sn_warm(first*SN_UNIT, MIN(n*SN_UNIT, sn.size-first*SN_UNIT), buf)) {
            break;
        }
    }
    if (sn.replay < 512 && !memcmp(table+3,"NTFS    ",8)) {
        sn_ntfs(0,buf,batch);
    } else if (sn.replay < 512 && lduw_le_p(table+510) == 0xaa55) {
        for (unsigned i = 446; i < 510; i += 16) {
            if (table[i+4] == 7) {
                sn_ntfs((uint64_t)(uint32_t)ldl_le_p(table+i+8)*512,buf,batch);
            } else if (table[i+4] == 0xee && sn_read(512,512,buf) &&
                       !memcmp(buf,"EFI PART",8) && ldl_le_p(buf+84) == 128 &&
                       ldq_le_p(buf+72) < sn.size/512) {
                uint8_t entries[4096];
                if (sn_read(ldq_le_p(buf+72)*512,sizeof(entries),entries)) {
                    for (unsigned j = 0; j < sizeof(entries); j += 128) {
                        uint64_t lba = ldq_le_p(entries+j+32);
                        if (lba && lba < sn.size/512) {
                            sn_ntfs(lba*512,buf,batch);
                        }
                    }
                }
                break;
            }
        }
    }
done:
    if (sn.log) {
        fprintf(stderr,"Sanaka prefetch bytes=%" PRIu64 " files=%u replay=%u\n",
                sn.bytes,sn.files,sn.replay);
    }
    sn.worker = NULL;
    aio_wait_kick();
}

void sanaka_boot_start(void)
{
    const char *ms = g_getenv("SANAKA_BOOT_MS");
    BlockBackend *blk = blk_by_name("drive0");
    if (!ms || !blk || !runstate_check(RUN_STATE_RUNNING) ||
        blk_get_aio_context(blk) != qemu_get_aio_context() ||
        (strcmp(ms,"2000") && strcmp(ms,"5000") && strcmp(ms,"8000"))) {
        return;
    }
    blk_ref(blk);
    sn = (SnBoot){ .blk = blk, .path = g_getenv("SANAKA_BOOT_FILE"),
                   .log = g_getenv("SANAKA_BOOT_LOG") != NULL,
                   .seen = g_hash_table_new(NULL,NULL), .warm = g_hash_table_new(NULL,NULL),
                   .deadline = g_get_monotonic_time() + atoi(ms)*1000,
                   .learn_until = g_get_monotonic_time() + 90000000 };
    sn.worker = qemu_coroutine_create(sn_prefetch,NULL);
    aio_co_schedule(qemu_get_aio_context(),sn.worker);
}

void sanaka_boot_stop(void)
{
    if (!sn.blk) {
        return;
    }
    sn.stop = true;
    AIO_WAIT_WHILE(qemu_get_aio_context(), sn.worker);
    if (sn.path && *sn.path && sn.count >= 256 && sn.tag && sn.count >= sn.replay/2) {
        g_autofree uint8_t *data = g_malloc(16+sn.count*4);
        memcpy(data,"SNKBOOT1",8);
        stq_le_p(data+8,sn.tag);
        memcpy(data+16,sn.learned,sn.count*4);
        g_file_set_contents(sn.path,(char *)data,16+sn.count*4,NULL);
    }
    if (sn.log) {
        fprintf(stderr,"Sanaka learned=%u prefetched-overlap=%u\n",sn.count,sn.hits);
    }
    g_hash_table_destroy(sn.warm);
    g_hash_table_destroy(sn.seen);
    blk_unref(sn.blk);
    sn.blk = NULL;
}
