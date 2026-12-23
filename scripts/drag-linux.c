// Transient read-only URI source for Electron's X11 and Wayland drag operation.
// Path lookups, directory enumeration and stat never contact the VM.
#define _GNU_SOURCE
#define FUSE_USE_VERSION 31
#include <fuse.h>
#include <errno.h>
#include <inttypes.h>
#include <langinfo.h>
#include <locale.h>
#include <poll.h>
#include <pthread.h>
#include <search.h>
#include <signal.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <time.h>
#include <unistd.h>

struct node {
    char *path;
    int index, dir;
    off_t size;
    struct node *child, *next;
};
static struct node root = {.path="/", .index=-1, .dir=1};
static time_t created;

static struct node *lookup(const char *path) {
    if (!strcmp(path, "/")) return &root;
    ENTRY *item = hsearch((ENTRY){(char *)path, NULL}, FIND);
    return item ? item->data : NULL;
}

static int attributes(const char *path, struct stat *st, struct fuse_file_info *fi) {
    (void)fi;
    struct node *n = lookup(path);
    if (!n) return -ENOENT;
    memset(st, 0, sizeof(*st));
    st->st_ino = n->index + 2;
    // The mount enforces read-only access. Copies on the destination stay editable.
    st->st_mode = n->dir ? S_IFDIR | 0700 : S_IFREG | 0600;
    st->st_mtime = st->st_ctime = st->st_atime = created;
    st->st_nlink = n->dir ? 2 : 1;
    st->st_size = n->size;
    st->st_uid = getuid(); st->st_gid = getgid();
    return 0;
}

static int list(const char *path, void *buf, fuse_fill_dir_t fill, off_t off,
                struct fuse_file_info *fi, enum fuse_readdir_flags flags) {
    (void)fi; (void)off; (void)flags;
    struct node *n = lookup(path);
    if (!n || !n->dir) return -ENOTDIR;
    fill(buf,".",NULL,0,0); fill(buf,"..",NULL,0,0);
    for (struct node *c = n->child; c; c = c->next)
        if (fill(buf,strrchr(c->path,'/')+1,NULL,0,0)) break;
    return 0;
}

static int open_file(const char *path, struct fuse_file_info *fi) {
    if ((fi->flags & O_ACCMODE) != O_RDONLY) return -EROFS;
    struct node *n = lookup(path);
    if (!n || n->dir) return -ENOENT;
    fi->fh = (uintptr_t)n;
    fi->keep_cache = 1;
    puts("OPEN");
    return 0;
}

static int close_file(const char *path, struct fuse_file_info *fi) {
    (void)path; (void)fi;
    puts("CLOSE");
    return 0;
}

static int read_file(const char *path, char *buf, size_t len, off_t off, struct fuse_file_info *fi) {
    (void)path;
    struct node *n = (void *)(uintptr_t)fi->fh;
    if (off < 0 || len > 1048576) return -EINVAL;
    if (off >= n->size || !len) return 0;
    if ((off_t)len > n->size-off) len = n->size-off;
    printf("READ %d %jd %zu\n", n->index, (intmax_t)off, len);
    // The parent closes the pipe on error. Never silently truncate a file.
    return fread(buf,1,len,stdin) == len ? (int)len : -EIO;
}

static void *watch_parent(void *unused) {
    (void)unused;
    struct pollfd p = {.fd=STDIN_FILENO, .events=POLLRDHUP};
    while (poll(&p,1,-1)<0 && errno==EINTR) {}
    kill(getpid(), SIGTERM);
    return NULL;
}

static void *mounted(struct fuse_conn_info *conn, struct fuse_config *config) {
    (void)conn;
    config->use_ino = 1;
    pthread_t watchdog;
    if (pthread_create(&watchdog,NULL,watch_parent,NULL)) { raise(SIGTERM); return NULL; }
    pthread_detach(watchdog);
    puts("READY");
    return NULL;
}

int main(int argc, char **argv) {
    if (argc != 2) return 2;
    created = time(NULL);
    setvbuf(stdout,NULL,_IOLBF,0);
    int utf8 = setlocale(LC_CTYPE, "") && !strcasecmp(nl_langinfo(CODESET), "UTF-8");
    int count;
    if (scanf("%d", &count)!=1 || getchar()!='\n' || count<1 || count>100000 || !hcreate(count*2)) return 2;
    struct node *nodes = calloc(count,sizeof(*nodes));
    if (!nodes) return 2;
    for (int i=0;i<count;i++) {
        struct node *n = &nodes[i];
        char *line = NULL; size_t cap = 0;
        intmax_t size;
        if (getline(&line,&cap,stdin)<0 || sscanf(line,"%d %jd",&n->dir,&size)!=2 || size<0) return 2;
        char *path = strchr(line,'/');
        if (!path) return 2;
        // Chromium can turn an unrepresentable path into a root file URI.
        if (!utf8) {
            for (const unsigned char *s=(unsigned char *)path; *s; ++s)
                if (*s >= 128) { puts("LOCALE"); return 2; }
        }
        path[strcspn(path,"\n")] = 0;
        char *leaf = strrchr(path,'/');
        if (!leaf[1] || !strcmp(leaf,"/..") || !strcmp(leaf,"/.") || lookup(path)) return 2;
        *leaf=0;
        struct node *parent = leaf==path ? &root : lookup(path);
        *leaf='/';
        if (!parent || !parent->dir) return 2;
        n->path=path; n->size=size; n->index=i;
        n->next=parent->child; parent->child=n;
        if (!hsearch((ENTRY){path,n},ENTER)) return 2;
    }
    struct fuse_operations ops = {.init=mounted,.getattr=attributes,.readdir=list,
        .open=open_file,.release=close_file,.read=read_file};
    char *args[] = {argv[0],"-f","-s","-o","ro,nosuid,nodev,noexec,default_permissions,fsname=Sanaka",argv[1],NULL};
    return fuse_main(6,args,&ops,NULL);
}
