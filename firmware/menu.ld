ENTRY(menu)
SECTIONS {
    . = 0xfff00010;
    .text : { KEEP(*(.start)) *(.text*) }
    .rodata : { *(.rodata*) }
    .data : { *(.data*) }
    .bss : { *(.bss*) }
    ASSERT(SIZEOF(.bss) == 0 && SIZEOF(.data) == 0, "Menu globals must be read-only")
    /DISCARD/ : { *(.comment) *(.note*) *(.eh_frame*) }
}
