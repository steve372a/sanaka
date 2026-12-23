"""Android-specific changes to the prepared QEMU tree, shared by x86 targets."""
from pathlib import Path
from simd import once


def stage_pcm_helpers(out):
    helper = out / 'fpu_helper.c'
    src = helper.read_text('utf8')
    key = '#include "neon-int.c.inc"'
    src = once(src, key, key + '''
#if !defined(__FAST_MATH__)
#include "media-sse.c.inc"
#endif''')
    key = '    if (width == 16) {\n        return sn_packed(status, out, left, right, bits, op);'
    src = once(src, key, '''#if !defined(__FAST_MATH__)
    if (bits == 32 && (op == 5 || op == 6) && (width == 16 || width == 32)) {
        return sn_media_clamp(out, left, right, width, op == 6);
    }
#endif
''' + key)
    header = out / 'ops_sse.h'
    text = header.read_text('utf8')
    for name, code in [('min', 5), ('max', 6)]:
        text = once(text, f'#define SN_FP_{name} 0', f'#define SN_FP_{name} {code}')
    for name, trunc in [('cvtps2dq', 'false'), ('cvttps2dq', 'true')]:
        key = 'void glue(helper_' + name + ', SUFFIX)(CPUX86State *env, ZMMReg *d, ZMMReg *s)\n{'
        text = once(text, key, key + '''
#if defined(SN_PACKED_INT) && !defined(__FAST_MATH__)
    if (sn_media_to_int(&env->sse_status, d, s, 8 << SHIFT, ''' + trunc + ''')) return;
#endif''')
    helper.write_text(src, encoding='utf8')
    header.write_text(text, encoding='utf8')
    inc = Path(__file__).with_name('media-sse.c.inc')
    (out / inc.name).write_bytes(inc.read_bytes())
    packed = out / 'sanaka-packed.c.inc'
    text = packed.read_text('utf8')
    # Allow signed zero in add/sub/mul and the numerator of a division.
    # A subnormal is never interchangeable with zero, even if DAZ is enabled.
    text = once(text, 'if (u-97 > 60 || v-97 > 60) {', '''if ((u-97 > 60 && (ldl_le_p((const char *)a+i*4) << 1) != 0) ||
                (v-97 > 60 && (op == 4 || (ldl_le_p((const char *)b+i*4) << 1) != 0))) {''')
    text = text.replace('for zero inputs, traps', 'for zero divisors, traps')
    packed.write_text(text, encoding='utf8')


def contiguous_dma(src):
    """Submit tightly packed rows as one validated GMR span per plane."""
    anchor = '    guest_plane_pitch = (uint64_t)image->size.height * guest_pitch;'
    return once(src, anchor, anchor + '''
    /* Retain block, pitch, guest and host bounds checks. GMR still splits
     * at physical page/run boundaries and tracks framebuffer writes. */
    if (!host_block_x && !guest_block_x && blocks_y > 1 &&
        row_bytes == guest_pitch && row_bytes == image->pitch &&
        row_bytes * blocks_y <= UINT32_MAX) {
        row_bytes *= blocks_y;
        blocks_y = 1;
    }''')


def stage_vgpu9(qemu, out):
    # The legacy DMA fallback writes a coherent CPU shadow. Keep the host
    # vertex/index object and its bindings when replacing its whole contents.
    # DISCARD permits a new backing slice without waiting on the prior draw.
    vgpu = (qemu / 'hw/display/vmware_vga_vgpu9.c').read_text('utf8')
    start = vgpu.index('static void vmsvga3d_dxvk_sync_surface_from_cpu(')
    end = vgpu.index('static void vmsvga3d_dxvk_sync_clear_targets_from_cpu(', start)
    key = '    if (info.resource_type == VMSVGA3D_D3D9_HOST_RESOURCE_TEXTURE ||'
    part = once(vgpu[start:end], key, '''    if (vmsvga3d_d3d9_transfer_buffer(&info) && surface->mip_count == 1 &&
        surface->mips && surface->mips[0].data && surface->storage_bytes &&
        surface->storage_bytes <= UINT32_MAX &&
        surface->mips[0].data_size >= surface->storage_bytes &&
        surface->dxvk_surface->d3d9_length == surface->storage_bytes &&
        !surface->dxvk_surface->d3d11_resident &&
        vmsvga3d_dxvk_surface_upload_buffer(s->dxvk, surface->dxvk_surface,
            surface->mips[0].data, (uint32_t)surface->storage_bytes)) {
        return;
    }

''' + key)
    (out / 'vmware_vga_vgpu9.c').write_text(vgpu[:start] + part + vgpu[end:], encoding='utf8')


def stage_media(qemu, out):
    stage_screen(qemu, out)
    stage_vgpu9(qemu, out)
    # Consult the controller rather than guessing the Windows DMA period. BDL
    # position and replay/migration state stay owned by the original controller.
    audio = qemu / 'hw/audio'
    controller = (audio / 'intel-hda.c').read_text('utf8')
    anchor = 'static bool intel_hda_xfer('
    prototype = 'uint32_t sn_hda_output_span(HDACodecDevice *dev, uint32_t stream);'
    controller = once(controller, anchor, prototype + '''
uint32_t sn_hda_output_span(HDACodecDevice *dev, uint32_t stream)
{
    HDACodecBus *bus = HDA_BUS(dev->qdev.parent_bus);
    IntelHDAState *d = container_of(bus, IntelHDAState, codecs);
    for (unsigned i = 4; i < 8; i++) {
        IntelHDAStream *st = &d->st[i];
        if (((st->ctl >> 20) & 15) != stream) {
            continue;
        }
        if (!st->bpl || st->be >= st->bentries || st->lpib >= st->bsize ||
            st->bp >= st->bpl[st->be].len) {
            return 0;
        }
        return MIN(st->bsize - st->lpib, st->bpl[st->be].len - st->bp);
    }
    return 0;
}

''' + anchor)
    (out / 'intel-hda.c').write_text(controller, encoding='utf8')

    codec = (audio / 'hda-codec.c').read_text('utf8')
    anchor = 'static void hda_audio_output_timer(void *opaque)'
    codec = once(codec, anchor, prototype + '''
/* Keep the 1 ms start, capture and clock correction units. After priming,
 * batch at most 3 ms of stereo PCM, shortening the next deadline at BDL
 * boundaries. Under pressure let the mixer drain before doing more DMA. */
static int64_t sn_hda_output_delay(HDAAudioStream *st)
{
    uint32_t rate = hda_bytes_per_second(st);
    int64_t filled = st->wpos - st->rpos;
    if (!rate || st->as.nchannels != 2 || st->as.freq > 48000 ||
        filled < (int64_t)B_SIZE / 8) {
        return HDA_TIMER_TICKS;
    }
    uint32_t span = sn_hda_output_span(&st->state->hda, st->stream);
    int64_t ticks = (uint64_t)span * NANOSECONDS_PER_SECOND / rate;
    return MAX(HDA_TIMER_TICKS, MIN(3 * HDA_TIMER_TICKS, ticks));
}

''' + anchor)
    start = codec.index(anchor)
    end = codec.index('static void hda_audio_output_cb', start)
    codec = codec[:start] + once(codec[start:end], 'now + HDA_TIMER_TICKS',
                               'now + sn_hda_output_delay(st)') + codec[end:]
    codec = once(codec, '''        /* drop buffer, reset timer adjust */
        st->rpos = 0;
        st->wpos = 0;
        st->buft_start = qemu_clock_get_ns(QEMU_CLOCK_VIRTUAL);
        trace_hda_audio_overrun(st->node->name);
        return;''', '''        /* Keep the queued PCM and its ring position. Rebase the DMA
         * clock to the data already fetched instead of replaying the whole
         * stall or dropping 8192 bytes at the moment playback recovers. */
        uint32_t rate = hda_bytes_per_second(st);
        if (rate) {
            st->buft_start = qemu_clock_get_ns(QEMU_CLOCK_VIRTUAL) -
                muldiv64(wpos, NANOSECONDS_PER_SECOND, rate);
        }
        trace_hda_audio_overrun(st->node->name);''')
    (out / 'hda-codec.c').write_text(codec, encoding='utf8')

    vnc = (qemu / 'ui/vnc.c').read_text('utf8')
    anchor = 'int vnc_raw_send_framebuffer_update(VncState *vs, int x, int y, int w, int h)'
    vnc = once(vnc, anchor, '''#if defined(__aarch64__) && defined(__ARM_NEON) && !HOST_BIG_ENDIAN
#include <arm_neon.h>
/* The RFB worker owns an isolated output buffer. Convert eight BGRX pixels
 * directly to the wire layout without a stack scanline or per-row append. */
static void sn_pack565(uint8_t *dst, const uint8_t *src, int n)
{
    while (n >= 8) {
        uint8x8x4_t p = vld4_u8(src);
        uint16x8_t r = vshll_n_u8(vand_u8(p.val[2], vdup_n_u8(0xf8)), 8);
        uint16x8_t g = vshll_n_u8(vand_u8(p.val[1], vdup_n_u8(0xfc)), 3);
        uint16x8_t b = vmovl_u8(vshr_n_u8(p.val[0], 3));
        vst1q_u8(dst, vreinterpretq_u8_u16(vorrq_u16(r, vorrq_u16(g, b))));
        src += 32;
        dst += 16;
        n -= 8;
    }
    for (; n > 0; n--, src += 4, dst += 2) {
        uint16_t p = ((src[2] & 0xf8) << 8) | ((src[1] & 0xfc) << 3) | (src[0] >> 3);
        memcpy(dst, &p, sizeof(p));
    }
}
#endif

''' + anchor)
    anchor = '    row = vnc_server_fb_ptr(vd, x, y);\n    for (i = 0; i < h; i++) {'
    vnc = once(vnc, anchor, '''    row = vnc_server_fb_ptr(vd, x, y);
#if defined(__aarch64__) && defined(__ARM_NEON) && !HOST_BIG_ENDIAN
    if (!vs->ioc && !vs->disconnecting && !vs->throttle_output_offset &&
        vs->vnc_encoding == VNC_ENCODING_RAW && vs->write_pixels == vnc_write_pixels_rgb565 &&
        w > 0 && w <= VNC_MAX_WIDTH && h > 0 && h <= VNC_MAX_HEIGHT) {
        size_t len = (size_t)w * h * 2;
        buffer_reserve(&vs->output, len);
        uint8_t *dst = vs->output.buffer + vs->output.offset;
        int stride = vnc_server_fb_stride(vd);
        for (i = 0; i < h; i++) {
            sn_pack565(dst + (size_t)i * w * 2, row + (size_t)i * stride, w);
        }
        vs->output.offset += len;
        return 1;
    }
#endif
    for (i = 0; i < h; i++) {''')
    # Raw local display only. A busy window often produces thousands of tiny
    # dirty rectangles. Keep distant changes separate and copy dense spans in
    # bulk. Do not change the adaptive or multi-client encoding paths.
    key = '    line_bytes = MIN(server_stride, guest_ll);'
    vnc = once(vnc, key, key + '''
    VncState *single = QTAILQ_FIRST(&vd->clients);
    bool local_raw = single && !QTAILQ_NEXT(single, next) && vd->non_adaptive &&
                     single->vnc_encoding == VNC_ENCODING_RAW &&
                     single->write_pixels == vnc_write_pixels_rgb565 &&
                     vd->guest.format == VNC_SERVER_FB_FORMAT &&
                     line_bytes >= width * VNC_SERVER_FB_BYTES &&
                     width % VNC_DIRTY_PIXELS_PER_BIT == 0;
''')
    key = '        for (; x < DIV_ROUND_UP(width, VNC_DIRTY_PIXELS_PER_BIT);'
    vnc = once(vnc, key, '''        if (local_raw) {
            unsigned long *dirty = vd->guest.dirty[y];
            int end = width / VNC_DIRTY_PIXELS_PER_BIT;
            while (x < end) {
                int next = find_next_zero_bit(dirty, end, x);
                int first = x, last = next;
                uint8_t *dst = server_row0 + (size_t)y * server_stride;
                const uint8_t *src = guest_row0 + (size_t)y * guest_stride;
                bitmap_clear(dirty, x, next - x);
                /* Reject clean runs cheaply, then trim unchanged edges.
                 * Split around long gaps to avoid sending a static desktop
                 * between two active windows, preserving all damage. */
                if (memcmp(dst + first * cmp_bytes, src + first * cmp_bytes,
                           (last - first) * cmp_bytes) != 0) {
                    int begin = -1, changed = -1;
                    for (int bit = first; bit < last; bit++) {
                        if (!memcmp(dst + bit * cmp_bytes, src + bit * cmp_bytes,
                                    VNC_DIRTY_PIXELS_PER_BIT * VNC_SERVER_FB_BYTES)) {
                            continue;
                        }
                        if (begin >= 0 && bit > changed + 4) {
                            int blocks = changed + 1 - begin;
                            memcpy(dst + begin * cmp_bytes, src + begin * cmp_bytes,
                                   blocks * cmp_bytes);
                            bitmap_set(single->dirty[y], begin, blocks);
                            has_dirty += blocks;
                            begin = -1;
                        }
                        if (begin < 0) begin = bit;
                        changed = bit;
                    }
                    if (begin >= 0) {
                        int blocks = changed + 1 - begin;
                        memcpy(dst + begin * cmp_bytes, src + begin * cmp_bytes,
                               blocks * cmp_bytes);
                        bitmap_set(single->dirty[y], begin, blocks);
                        has_dirty += blocks;
                    }
                }
                x = find_next_bit(dirty, end, next);
            }
        }
''' + key)
    # Schedule from the original frame start. A single late frame should not
    # add another full refresh interval to the cost of that frame.
    vnc = once(vnc, '''    if (vd->next_refresh_ns <= now) {
        vd->next_refresh_ns = now + VNC_REFRESH_PERIOD_NS;
    }''', '''    if (vd->next_refresh_ns <= now) {
        vd->next_refresh_ns = now + SCALE_MS;
    }''')
    (out / 'vnc.c').write_text(vnc, encoding='utf8')


def stage_screen(qemu, out, *, windows=False):
    """Queue a bounded transfer before the snapshot EVENT on Android and Windows.

    Keep the existing cumulative mailbox, newest-ready selection, retirement
    and explicit switch/quiesce waits. Only the selected completed PBO is mapped.
    """
    s = (qemu / 'hw/display/vmware_vga_dxvk.c').read_text('utf8')
    field = '    void (*sanaka_batch)(void *, int);'
    s = once(s, field, field + '''
    int (*sn_queue_screen)(void *, void *);
    int (*sn_upload)(void *, const void *, uint32_t, uint32_t);
    int (*sn_read_shadow)(void *, void *, uint32_t, uint32_t);''')
    key = '        memcpy(&dxvk->sanaka_batch, &batch, sizeof(dxvk->sanaka_batch));'
    lookup = 'vmsvga3d_dxvk_get_symbol' if windows else 'dlsym'
    s = once(s, key, key + f'''
        void *queue = {lookup}(dxvk->d3d9_library, "SanakaGLQueueScreen");
        void *upload = {lookup}(dxvk->d3d9_library, "SanakaGLUpload");
        memcpy(&dxvk->sn_upload, &upload, sizeof(dxvk->sn_upload));
        memcpy(&dxvk->sn_queue_screen, &queue, sizeof(dxvk->sn_queue_screen));
        void *read_shadow = {lookup}(dxvk->d3d9_library, "SanakaGLReadShadow");
        memcpy(&dxvk->sn_read_shadow, &read_shadow, sizeof(dxvk->sn_read_shadow));''')
    start = s.index('bool vmsvga3d_dxvk_surface_upload_level(')
    end = s.index('bool vmsvga3d_dxvk_surface_readback_level(',start)
    key = '    if (direct_lock_texture) {'
    part = once(s[start:end], key, '''    if (dxvk->sn_upload && depth == 1 && !direct_lock_texture &&
        surface->d3d9_resource_type == VMSVGA3D_D3D9_HOST_RESOURCE_TEXTURE &&
        vmsvga3d_dxvk_surface_level_acquire(surface, false, level, &destination_surface)) {
        success = dxvk->sn_upload(destination_surface, data, row_bytes, rows);
        if (success) {
            goto out;
        }
        vmsvga3d_dxvk_release(destination_surface,
                              VMSVGA3D_DXVK_IDIRECT3DDEVICE9_RELEASE);
        destination_surface = NULL;
    }
''' + key)
    s = s[:start] + part + s[end:]
    start = s.index('bool vmsvga3d_dxvk_surface_readback_level(')
    end = s.index('bool vmsvga3d_dxvk_surface_readback_rects(', start)
    key = '    if ((surface->d3d9_usage & VMSVGA3D_DXVK_D3DUSAGE_RENDERTARGET) != 0 ||'
    part = once(s[start:end], key, '''    if (dxvk->sn_read_shadow &&
        (surface->d3d9_usage & VMSVGA3D_DXVK_D3DUSAGE_RENDERTARGET) &&
        dxvk->sn_read_shadow(source_surface, data, row_bytes, rows)) {
        success = true;
        goto out;
    }
''' + key)
    s = s[:start] + part + s[end:]
    key = '    bool d3d9_staging_submitted;'
    s = once(s, key, key + '\n    bool sn_copy_in_snapshot;')
    start = s.index('vmsvga3d_dxvk_d3d9_screen_readback_submit(')
    end = s.index('vmsvga3d_dxvk_d3d9_screen_readback_poll(', start)
    part = s[start:end]
    key = '    result = issue(slot->query, VMSVGA3D_DXVK_D3DISSUE_END);'
    part = once(part, key, '''    /* The snapshot fence now also covers an asynchronous readback for
     * common desktop formats. Older libraries and oversized targets keep
     * the original two-event path. Each slot owns its own staging storage. */
    slot->sn_copy_in_snapshot = false;
    if (dxvk->sn_queue_screen && bytes_per_pixel == 4 &&
        (slot->format == 21 || slot->format == 22) &&
        (uint64_t)width * height <= 2097152) {
        slot->sn_copy_in_snapshot = dxvk->sn_queue_screen(
            slot->render_target, slot->staging) != 0;
    }''' + ('' if windows else ''' else if (!dxvk->sn_queue_screen && bytes_per_pixel == 4 &&
               (slot->format == 21 || slot->format == 22) &&
               (uint64_t)width * height <= 2097152) {
        VMSVGA3DDxvkGetRenderTargetData copy = NULL;
        if (vmsvga3d_dxvk_get_method(
                dxvk->d3d9_device,
                VMSVGA3D_DXVK_IDIRECT3DDEVICE9_GET_RENDER_TARGET_DATA,
                &copy, sizeof(copy))) {
            slot->sn_copy_in_snapshot = vmsvga3d_dxvk_succeeded(
                copy(dxvk->d3d9_device, slot->render_target, slot->staging));
        }
    }''') + '\n' + key)
    s = s[:start] + part + s[end:]
    start = s.index('vmsvga3d_dxvk_d3d9_screen_readback_staging_poll(')
    end = s.index('vmsvga3d_dxvk_d3d9_screen_readback_submit(', start)
    part = once(s[start:end], '    if (!slot->d3d9_staging_submitted) {', '''    if (slot->sn_copy_in_snapshot) {
        /* Both active and retired callers have already checked the first
         * EVENT, including the wait=true quiesce and frontend handoff. */
        return VMSVGA3D_DXVK_SCREEN_READBACK_POLL_READY;
    }
    if (!slot->d3d9_staging_submitted) {''')
    s = s[:start] + part + s[end:]
    (out / 'vmware_vga_dxvk.c').write_text(s, encoding='utf8')
