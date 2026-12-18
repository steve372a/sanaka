#define _GNU_SOURCE
#include <jni.h>
#include <sched.h>

/* Read the app's own mask, independent of any restrictions applied to QEMU. */
JNIEXPORT jintArray JNICALL
Java_com_sanakaprix_sanaka_CoreTopology_affinity(JNIEnv *env, jclass type)
{
    cpu_set_t mask;
    if (sched_getaffinity(0, sizeof(mask), &mask)) return NULL;
    jint ids[CPU_SETSIZE];
    int n = 0;
    for (int i = 0; i < CPU_SETSIZE; ++i) {
        if (CPU_ISSET(i, &mask)) ids[n++] = i;
    }
    jintArray result = (*env)->NewIntArray(env, n);
    if (result) (*env)->SetIntArrayRegion(env, result, 0, n, ids);
    return result;
}
