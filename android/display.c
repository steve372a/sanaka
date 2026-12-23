#include <android/bitmap.h>
#include <jni.h>
#include <stdint.h>
#include <string.h>
#if defined(__aarch64__)
#include <arm_neon.h>
#endif

/* QEMU XRGB8888 has an unspecified high byte. Swizzle and force opaque
 * while copying, so neither a second bitmap nor an alpha pass is needed. */
static inline void copy_bgrx(uint8_t *dst, const uint8_t *src, size_t bytes)
{
#if defined(__aarch64__)
    const uint8x16_t order = {2,1,0,3, 6,5,4,7, 10,9,8,11, 14,13,12,15};
    const uint8x16_t opaque = vreinterpretq_u8_u32(vdupq_n_u32(0xff000000u));
    for (; bytes >= 16; bytes -= 16, src += 16, dst += 16) {
        vst1q_u8(dst, vorrq_u8(vqtbl1q_u8(vld1q_u8(src), order), opaque));
    }
#endif
    for (; bytes; bytes -= 4, src += 4, dst += 4) {
        dst[0] = src[2]; dst[1] = src[1]; dst[2] = src[0]; dst[3] = 255;
    }
}

/* Apply ordered RFB rectangles without touching pixels outside the damage. */
JNIEXPORT jboolean JNICALL
Java_com_sanakaprix_sanaka_GuestView_copyRegions(JNIEnv *env, jclass type,
        jobject bitmap, jbyteArray bytes, jintArray bounds, jint count)
{
    AndroidBitmapInfo info;
    jint rects[256 * 4];
    if (count < 1 || count > 256 || !bitmap || !bytes || !bounds ||
        (*env)->GetArrayLength(env, bounds) < count * 4 ||
        AndroidBitmap_getInfo(env, bitmap, &info) != ANDROID_BITMAP_RESULT_SUCCESS ||
        info.width > 4096 || info.height > 4096) return JNI_FALSE;
    size_t bpp = info.format == ANDROID_BITMAP_FORMAT_RGBA_8888 ? 4 :
                 info.format == ANDROID_BITMAP_FORMAT_RGB_565 ? 2 : 0;
    if (!bpp || info.stride < bpp * info.width) return JNI_FALSE;

    size_t remaining = (*env)->GetArrayLength(env, bytes);
    (*env)->GetIntArrayRegion(env, bounds, 0, 4 * count, rects);
    if ((*env)->ExceptionCheck(env)) return JNI_FALSE;
    for (int i = 0; i < count * 4; i += 4) {
        uint32_t x = rects[i], y = rects[i+1], w = rects[i+2], h = rects[i+3];
        if (!w || !h || x >= info.width || y >= info.height ||
            w > info.width - x || h > info.height - y || bpp * w * h > remaining)
            return JNI_FALSE;
        remaining -= bpp * w * h;
    }

    void *base;
    if (AndroidBitmap_lockPixels(env, bitmap, &base) != ANDROID_BITMAP_RESULT_SUCCESS)
        return JNI_FALSE;
    void *input = (*env)->GetPrimitiveArrayCritical(env, bytes, NULL);
    if (input) {
        const uint8_t *src = input;
        for (int i = 0; i < count * 4; i += 4) {
            size_t row = bpp * rects[i+2];
            uint8_t *dst = (uint8_t *)base + (size_t)rects[i+1] * info.stride + bpp * rects[i];
            int rows = rects[i+3];
            if (row == info.stride) {
                row *= rows;
                rows = 1;
            }
            for (int y = 0; y < rows; ++y) {
                uint8_t *line = dst + y * (size_t)info.stride;
                if (bpp == 4) copy_bgrx(line, src, row);
                else memcpy(line, src, row);
                src += row;
            }
        }
        (*env)->ReleasePrimitiveArrayCritical(env, bytes, input, JNI_ABORT);
    }
    int result = AndroidBitmap_unlockPixels(env, bitmap);
    return input && result == ANDROID_BITMAP_RESULT_SUCCESS;
}
