// Shared by SeaBIOS POST and the freestanding i386 menu in the ROM prefix.
#ifndef SANAKA_MENU_H
#define SANAKA_MENU_H
#define SN_MAX 64
#define SN_ADDR 0xfff00000u
#define SN_PORT 0x50c
struct sn_device { unsigned char type, number; unsigned short bus; unsigned int mib; };
struct sn_menu {
    unsigned int *fb, *back;
    unsigned int (*now)(unsigned int);
    int (*input)(int *, int *, int *);
    void (*wait)(void);
    void (*frame)(void *, const void *, unsigned int);
    void (*trace)(int, int, int);
    int setup, count, order, hold, speed, linked;
    struct sn_device devices[SN_MAX];
    void *disk;
    int (*read64k)(void *, unsigned int, void *);
    unsigned int svga, fifo, video;
    int clock[6], apply_clock;
};

// Heap-free console shared by SeaBIOS INT 18/19 and the EFI application.
// Sprite 130 points at the catalog, followed by sorted Unicode glyphs.
struct sn_console {
    volatile unsigned char *base;
    unsigned int bytes, x, y, code, need;
};
struct sn_catalog {
    unsigned int strings, glyphs, count;
};
struct sn_glyph { unsigned int code, offset; };
static inline const struct sn_catalog *sn_catalog_at(const void *atlas)
{
    const unsigned int *offsets = atlas;
    return (const void *)((const unsigned char *)atlas + offsets[260]);
}
static inline const char *sn_translate(const void *atlas, const char *original)
{
    const struct sn_catalog *cat = sn_catalog_at(atlas);
    const char *p = (const char *)cat + cat->strings;
    while (*p) {
        const char *s = original;
        while (*p && *p == *s) { p++; s++; }
        int equal = !*p && !*s;
        while (*p++) {}
        if (equal) return p;
        while (*p++) {}
    }
    return original;
}
static inline void sn_character(struct sn_console *c, const void *atlas, unsigned char b)
{
    if (b >= 0xc0) {
        c->need = b >= 0xf0 ? 3 : b >= 0xe0 ? 2 : 1;
        c->code = b & (63 >> c->need);
        return;
    }
    if (c->need && b >= 128) {
        c->code = (c->code << 6) | (b & 63);
        if (--c->need) return;
    } else { c->code = b; c->need = 0; }
    unsigned int ch = c->code, w = ch < 128 ? 9 : 16;
    if (ch == '\r') { c->x = 0; return; }
    if (ch == '\n' || c->x + w > 640) { c->x = 0; c->y += 20; }
    if (ch == '\n') return;
    unsigned int stride = 640 * c->bytes, i, y;
    while (c->y >= 480) {
        for (i = 0; i < 460 * stride; i++) c->base[i] = c->base[i + 20 * stride];
        for (; i < 480 * stride; i++) c->base[i] = 0;
        c->y -= 20;
    }
    const struct sn_catalog *cat = sn_catalog_at(atlas);
    const struct sn_glyph *table = (const void *)((const unsigned char *)cat + cat->glyphs);
    unsigned int lo = 0, hi = cat->count;
    while (lo < hi) {
        unsigned int mid = (lo + hi) / 2;
        if (table[mid].code < ch) lo = mid + 1; else hi = mid;
    }
    if (lo == cat->count || table[lo].code != ch) { lo = '?' - 32; w = 9; }
    const unsigned char *mask = (const unsigned char *)cat + table[lo].offset;
    for (y = 0; y < 20; y++) {
        volatile unsigned char *p = c->base + (c->y + y) * stride + c->x * c->bytes;
        for (i = 0; i < w; i++, p += c->bytes) {
            p[0] = p[1] = p[2] = *mask++;
        }
    }
    c->x += w;
}
#endif
