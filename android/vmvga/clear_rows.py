"""Specialize Android SVGA shadow clears for constant-size little-endian pixels.

Keep clipped rectangles, row padding and partial stencil/depth writes intact.
Use memcpy to allow unaligned rows without violating aliasing.
"""

from simd import once


def clear_rows(s):
    key = """            for (x = 0; x < rect.w; x++) {
                vmsvga3d_store_le(row + (uint64_t)x * bytes, bytes, value);"""
    s = once(
        s,
        key,
        """            if (bytes == 4) {
                uint32_t word = cpu_to_le32(value);
                for (x = 0; x < rect.w; ++x) memcpy(row + (size_t)x * 4, &word, 4);
                continue;
            } else if (bytes == 2) {
                uint16_t word = cpu_to_le16(value);
                for (x = 0; x < rect.w; ++x) memcpy(row + (size_t)x * 2, &word, 2);
                continue;
            } else if (bytes == 1) {
                memset(row, (uint8_t)value, rect.w);
                continue;
            }
""" + key,
    )
    key = """            for (x = 0; x < rect.w; x++) {
                uint8_t *pixel = row + (uint64_t)x * bytes;"""
    s = once(
        s,
        key,
        """            if (bytes == 4 || bytes == 2) {
                uint32_t keep = ~((clear_depth ? depth_mask : 0) | (clear_stencil ? stencil_mask : 0));
                uint32_t bits = (depth_value & ~(clear_stencil ? stencil_mask : 0)) | stencil_value;
                if (bytes == 4) {
                    keep = cpu_to_le32(keep);
                    bits = cpu_to_le32(bits);
                    for (x = 0; x < rect.w; ++x) {
                        uint32_t word;
                        memcpy(&word, row + (size_t)x * 4, 4);
                        word = (word & keep) | bits;
                        memcpy(row + (size_t)x * 4, &word, 4);
                    }
                } else {
                    keep = cpu_to_le16(keep);
                    bits = cpu_to_le16(bits);
                    for (x = 0; x < rect.w; ++x) {
                        uint16_t word;
                        memcpy(&word, row + (size_t)x * 2, 2);
                        word = (word & keep) | bits;
                        memcpy(row + (size_t)x * 2, &word, 2);
                    }
                }
                continue;
            }
""" + key,
    )
    return s
