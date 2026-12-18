// Receive only the open documents selected for this process, then exec QEMU.
#include <stddef.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/socket.h>
#include <sys/un.h>
#include <unistd.h>
#include <sys/time.h>

int main(int argc, char **argv) {
    if (argc < 4) return 2;
    int count = atoi(argv[2]);
    struct sockaddr_un addr = {.sun_family = AF_UNIX};
    size_t n = strlen(argv[1]);
    if (count < 1 || count > 48 || n >= sizeof(addr.sun_path)) return 2;
    memcpy(addr.sun_path+1, argv[1], n);
    int s = socket(AF_UNIX, SOCK_STREAM | SOCK_CLOEXEC, 0);
    if (s < 0 || connect(s,(struct sockaddr *)&addr,offsetof(struct sockaddr_un,sun_path)+1+n)) return 3;
    struct timeval timeout = {.tv_sec=10};
    setsockopt(s,SOL_SOCKET,SO_RCVTIMEO,&timeout,sizeof(timeout));
    char byte;
    struct iovec iov = {&byte,1};
    union { struct cmsghdr align; char data[CMSG_SPACE(sizeof(int)*48)]; } control;
    struct msghdr msg = {.msg_iov=&iov,.msg_iovlen=1,.msg_control=control.data,.msg_controllen=sizeof(control)};
    if (recvmsg(s,&msg,0) != 1 || (msg.msg_flags & MSG_CTRUNC)) return 4;
    struct cmsghdr *header = CMSG_FIRSTHDR(&msg);
    if (!header || header->cmsg_level != SOL_SOCKET || header->cmsg_type != SCM_RIGHTS ||
        header->cmsg_len != CMSG_LEN(sizeof(int)*count)) return 5;
    int *fds = (int *)CMSG_DATA(header);
    close(s);
    for (int i=0;i<count;i++) {
        if (fds[i]>=64 || dup2(fds[i],64+i)<0) return 6;
        close(fds[i]);
    }
    execv(argv[3],argv+3);
    perror("Sanaka document launcher");
    return 7;
}
