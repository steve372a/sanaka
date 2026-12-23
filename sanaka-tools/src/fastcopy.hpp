#pragma once
#include <windows.h>
#include <shlobj.h>
#include <commdlg.h>
#include <string>

namespace fastcopy {
using std::wstring;
constexpr DWORD chunk = 1024 * 1024;
constexpr auto title = L"Sanaka · 高速复制";
struct Progress {
    IProgressDialog *ui;
    DWORD tick;
    bool update(ULONGLONG done, ULONGLONG size) {
        if (!ui) return true;
        DWORD now = GetTickCount();
        if (done && done < size && now - tick < 100) return true;
        tick = now;
        ui->SetProgress64(done, size ? size : 1);
        return !ui->HasUserCancelled();
    }
};

// Use the shell copy engine when additional streams (e.g. Zone.Identifier)
// or special file semantics would be lost by a plain data stream copy.
inline bool singleStream(const wchar_t *src) {
    struct Stream { LARGE_INTEGER size; WCHAR name[MAX_PATH + 36]; } entry;
    HMODULE k = GetModuleHandleW(L"kernel32.dll");
    auto first = (HANDLE(WINAPI *)(LPCWSTR,int,void*,DWORD))GetProcAddress(k,"FindFirstStreamW");
    auto next = (BOOL(WINAPI *)(HANDLE,void*))GetProcAddress(k,"FindNextStreamW");
    if (!first || !next) return false;
    HANDLE h = first(src,0,&entry,0);
    if (h == INVALID_HANDLE_VALUE) return false;
    bool only = !wcscmp(entry.name,L"::$DATA") && !next(h,&entry) && GetLastError()==ERROR_HANDLE_EOF;
    FindClose(h);
    return only;
}
inline DWORD CALLBACK systemProgress(LARGE_INTEGER total, LARGE_INTEGER done,
    LARGE_INTEGER, LARGE_INTEGER, DWORD, DWORD, HANDLE, HANDLE, LPVOID ctx) {
    return static_cast<Progress*>(ctx)->update(done.QuadPart,total.QuadPart) ? PROGRESS_CONTINUE : PROGRESS_CANCEL;
}

inline DWORD copy(const wchar_t *src, const wchar_t *dst, Progress &progress) {
    if (GetFileAttributesW(dst) != INVALID_FILE_ATTRIBUTES) return ERROR_FILE_EXISTS;
    WIN32_FILE_ATTRIBUTE_DATA meta;
    if (!GetFileAttributesExW(src,GetFileExInfoStandard,&meta)) return GetLastError();
    if (meta.dwFileAttributes & FILE_ATTRIBUTE_DIRECTORY) return ERROR_DIRECTORY;
    const ULONGLONG size = (ULONGLONG(meta.nFileSizeHigh)<<32) | meta.nFileSizeLow;
    const DWORD special = FILE_ATTRIBUTE_ENCRYPTED | FILE_ATTRIBUTE_SPARSE_FILE |
        FILE_ATTRIBUTE_REPARSE_POINT | FILE_ATTRIBUTE_COMPRESSED | FILE_ATTRIBUTE_OFFLINE;
    if (size < 8*chunk || (meta.dwFileAttributes & special) || !singleStream(src)) {
        return CopyFileExW(src,dst,systemProgress,&progress,NULL,COPY_FILE_FAIL_IF_EXISTS) ? 0 : GetLastError();
    }
    wstring path(dst);
    wchar_t leaf[60];
    wsprintfW(leaf,L".sanaka-%08x-%08x.tmp",GetCurrentProcessId(),GetTickCount());
    wstring tmp = path.substr(0,path.find_last_of(L"\\/")+1) + leaf;
    if (tmp.size() >= MAX_PATH) return ERROR_FILENAME_EXCED_RANGE;
    HANDLE input = CreateFileW(src,GENERIC_READ,FILE_SHARE_READ,NULL,OPEN_EXISTING,FILE_FLAG_NO_BUFFERING,NULL);
    if (input==INVALID_HANDLE_VALUE) return GetLastError();
    LARGE_INTEGER current;
    if (!GetFileSizeEx(input,&current) || ULONGLONG(current.QuadPart)!=size) {
        CloseHandle(input);
        return ERROR_READ_FAULT;
    }
    // Avoid padding the destination or truncating an unaligned file.
    DWORD flags = size % 4096 ? FILE_FLAG_SEQUENTIAL_SCAN : FILE_FLAG_NO_BUFFERING;
    HANDLE output = CreateFileW(tmp.c_str(),GENERIC_WRITE,0,NULL,CREATE_NEW,flags,NULL);
    if (output==INVALID_HANDLE_VALUE) {
        DWORD error = GetLastError(); CloseHandle(input); return error;
    }
    void *buffer = VirtualAlloc(NULL,chunk,MEM_RESERVE|MEM_COMMIT,PAGE_READWRITE);
    DWORD error = buffer ? 0 : ERROR_NOT_ENOUGH_MEMORY;
    ULONGLONG done = 0;
    while (!error && done < size) {
        if (!progress.update(done,size)) { error = ERROR_REQUEST_ABORTED; break; }
        DWORD got = 0, written = 0;
        if (!ReadFile(input,buffer,chunk,&got,NULL)) { error = GetLastError(); break; }
        if (!got || got > size-done || (got < chunk && got != size-done)) { error = ERROR_READ_FAULT; break; }
        if (!WriteFile(output,buffer,got,&written,NULL)) { error = GetLastError(); break; }
        if (got!=written) { error = ERROR_WRITE_FAULT; break; }
        done += got;
    }
    if (buffer) VirtualFree(buffer,0,MEM_RELEASE);
    if (!error && !SetFileTime(output,NULL,NULL,&meta.ftLastWriteTime)) error = GetLastError();
    if (!error && !FlushFileBuffers(output)) error = GetLastError();
    if (!CloseHandle(output) && !error) error = GetLastError();
    CloseHandle(input);
    if (!error && !progress.update(done,size)) error = ERROR_REQUEST_ABORTED;
    if (!error && !MoveFileW(tmp.c_str(),dst)) error = GetLastError();
    if (error) DeleteFileW(tmp.c_str());
    return error;
}

inline void launch(HWND owner) {
    wchar_t exe[MAX_PATH] = {};
    DWORD length = GetModuleFileNameW(NULL,exe,MAX_PATH);
    if (!length || length>=MAX_PATH || (INT_PTR)ShellExecuteW(owner,L"open",exe,L"--fast-copy",NULL,SW_SHOWNORMAL)<=32)
        MessageBoxW(owner,L"无法启动高速复制。",title,MB_ICONWARNING);
}
inline int choose() {
    wchar_t src[MAX_PATH]={}, dst[MAX_PATH]={};
    OPENFILENAMEW ofn={}; ofn.lStructSize=sizeof(ofn);
    ofn.lpstrTitle=L"选择要复制的文件"; ofn.lpstrFile=src; ofn.nMaxFile=MAX_PATH;
    ofn.lpstrFilter=L"所有文件\0*.*\0";
    ofn.Flags=OFN_EXPLORER|OFN_FILEMUSTEXIST|OFN_NOCHANGEDIR|OFN_HIDEREADONLY;
    if (!GetOpenFileNameW(&ofn)) return 0;
    lstrcpynW(dst,src+ofn.nFileOffset,MAX_PATH);
    ofn.lpstrFile=dst; ofn.lpstrTitle=L"选择保存位置和新文件名";
    ofn.Flags=OFN_EXPLORER|OFN_PATHMUSTEXIST|OFN_NOCHANGEDIR|OFN_HIDEREADONLY;
    if (!GetSaveFileNameW(&ofn)) return 0;
    Progress p={};
    if (FAILED(CoCreateInstance(CLSID_ProgressDialog,NULL,CLSCTX_INPROC_SERVER,IID_IProgressDialog,(void**)&p.ui))) {
        MessageBoxW(NULL,L"无法打开复制进度窗口。",title,MB_ICONWARNING); return 1;
    }
    p.ui->SetTitle(title); p.ui->SetLine(1,src,TRUE,NULL); p.ui->SetLine(2,dst,TRUE,NULL);
    p.ui->StartProgressDialog(NULL,NULL,PROGDLG_AUTOTIME,NULL);
    DWORD error = copy(src,dst,p);
    p.ui->StopProgressDialog(); p.ui->Release();
    if (error==ERROR_REQUEST_ABORTED || error==ERROR_CANCELLED) return 0;
    wchar_t reason[512]={};
    if (error) FormatMessageW(FORMAT_MESSAGE_FROM_SYSTEM|FORMAT_MESSAGE_IGNORE_INSERTS,NULL,error,0,reason,512,NULL);
    const wchar_t *message = !error ? L"文件已复制。" :
        (error==ERROR_ALREADY_EXISTS || error==ERROR_FILE_EXISTS) ? L"目标文件已存在，请换个名字。" :
        (*reason ? reason : L"复制失败，请检查磁盘空间和访问权限。");
    MessageBoxW(NULL,message,title,error ? MB_ICONWARNING : MB_ICONINFORMATION);
    return error ? 1 : 0;
}
inline int dialog() {
    if (FAILED(OleInitialize(NULL))) return 1;
    int result=choose(); OleUninitialize(); return result;
}
} // namespace fastcopy
