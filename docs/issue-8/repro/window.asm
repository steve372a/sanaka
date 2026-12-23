; Read-only 512-byte BIOS guest. Every key moves one text window.
bits 16
org 0x7c00
    xor ax,ax
    mov ds,ax
    mov ss,ax
    mov sp,0x7c00
    mov ax,3
    int 0x10
    mov ah,1
    mov cx,0x2000
    int 0x10
    mov ax,0xb800
    mov es,ax
    cld
paint:
    xor di,di
    mov ax,0x1120
    mov cx,2000
    rep stosw
    xor di,di
    mov si,banner
    mov ah,0x1f
    call write
    mov di,[offset]
    mov bp,12
row:
    push di
    mov ax,0x7020
    cmp bp,12
    jne fill
    mov ah,0x30
fill:
    mov cx,38
    rep stosw
    pop di
    add di,160
    dec bp
    jnz row
    mov di,[offset]
    mov si,title
    mov ah,0x3f
    call write
    mov di,[offset]
    add di,160*3+6
    mov si,body
    mov ah,0x71
    call write
    add di,160*2-64
    mov si,caption
    mov ah,0x78
    call write
    add di,160*3-64
    mov ax,0x3020
    mov cx,30
    rep stosw
    xor ah,ah
    int 0x16
    add word [offset],180
    cmp word [offset],160*7
    jb paint
    mov word [offset],160*3+4
    jmp paint
write:
    lodsb
    test al,al
    jz done
    stosw
    jmp write
done: ret
offset dw 160*3+4
banner db '  SANAKA    /    WEB CONSOLE                                    VNC     QEMU',0
title db '  Display check                  -  x',0
body db 'One guest, two browser sessions.',0
caption db 'Only one window should be here. ',0
times 510-($-$$) db 0
dw 0xaa55
