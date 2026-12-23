/* SPDX-License-Identifier: LGPL-2.1-or-later
 * Fixed work, including process startup. Use inside the disposable guest. */
#include <windows.h>
#include <stdio.h>
#include <string.h>
#ifndef ARCHIVE_PASSES
#define ARCHIVE_PASSES 3
#endif
static HANDLE port;
static LARGE_INTEGER hz;
static void report(const char *s) {
    DWORD written;
    puts(s);
    fflush(stdout);
    WriteFile(port, s, (DWORD)strlen(s), &written, NULL);
    WriteFile(port, "\n", 1, &written, NULL);
}
static int execute(const char *exe, const char *args, int round, const char *task) {
    STARTUPINFOA si = {0};
    PROCESS_INFORMATION pi = {0};
    LARGE_INTEGER begin, end;
    char cmd[512], msg[128];
    DWORD code = 999;
    si.cb = sizeof(si);
    snprintf(cmd, sizeof(cmd), "D:\\%s.exe %s", exe, args);
    QueryPerformanceCounter(&begin);
    if (!CreateProcessA(NULL, cmd, NULL, NULL, FALSE, CREATE_NO_WINDOW,
                        NULL, NULL, &si, &pi)) return 0;
    WaitForSingleObject(pi.hProcess, INFINITE);
    GetExitCodeProcess(pi.hProcess, &code);
    QueryPerformanceCounter(&end);
    CloseHandle(pi.hThread);
    CloseHandle(pi.hProcess);
    snprintf(msg, sizeof(msg), "%s %d %s %lu us exit=%lu", exe, round, task,
             (unsigned long)((end.QuadPart-begin.QuadPart)*1000000/hz.QuadPart), code);
    report(msg);
    return code == 0;
}
int main(void) {
    char dir[MAX_PATH], unique[MAX_PATH + 32];
    DCB config = {0};
    port = CreateFileA("COM1", GENERIC_WRITE, 0, NULL, OPEN_EXISTING, 0, NULL);
    if (port == INVALID_HANDLE_VALUE) return 1;
    config.DCBlength = sizeof(config);
    config.BaudRate = 115200;
    config.ByteSize = 8;
    config.fBinary = TRUE;
    SetCommState(port, &config);
    QueryPerformanceFrequency(&hz);
    report("SANAKA ARCHIVE");
    DWORD len = GetTempPathA(sizeof(dir), dir);
    if (!len || len >= sizeof(dir)) goto fail;
    snprintf(unique, sizeof(unique), "%ssn-archive-%lu", dir, GetCurrentProcessId());
    if (!CreateDirectoryA(unique, NULL) || !SetCurrentDirectoryA(unique)) goto fail;
    for (int i = 0; i < 2 * ARCHIVE_PASSES; i++) {
        const char *exe = ((i + (i / 2)) & 1) ? "z64" : "z32";
        if (!execute(exe, "a -t7z -mx=1 -mmt=2 pack.7z D:\\INPUT.TXT", i/2, "pack") ||
            !execute(exe, "x -y pack.7z", i/2, "unpack")) goto fail;
        FILE *a = fopen("D:\\INPUT.TXT", "rb"), *b = fopen("INPUT.TXT", "rb");
        if (!a || !b) { report("OPEN ERROR"); goto fail; }
        for (;;) {
            char x[8192], y[8192];
            size_t n = fread(x,1,sizeof(x),a);
            if (fread(y,1,sizeof(y),b) != n || memcmp(x,y,n)) { report("MISMATCH"); goto fail; }
            if (!n) break;
        }
        if (ferror(a) || ferror(b)) goto fail;
        fclose(a); fclose(b);
        /* 7-Zip preserves the source CD's read-only attribute. */
        if (!SetFileAttributesA("INPUT.TXT", FILE_ATTRIBUTE_NORMAL) ||
            !DeleteFileA("INPUT.TXT") || !DeleteFileA("pack.7z")) {
            report("TEMP CLEANUP ERROR");
            goto fail;
        }
    }
    report("DONE");
    CloseHandle(port);
    Sleep(4500);
    return 0;
fail:
    report("FAILED");
    CloseHandle(port);
    return 2;
}
