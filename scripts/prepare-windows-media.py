"""Share the VMVGA transfers with Android, leaving host audio and TCG alone."""
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'android/vmvga'))
from clear_rows import clear_rows
from mobile_media import contiguous_dma, stage_screen, stage_vgpu9


def prepare(qemu):
    display = qemu / 'hw/display'
    dma = display / 'vmware_vga_3d.c'
    text = dma.read_text('utf8')
    if 'row_bytes *= blocks_y;' not in text:
        dma.write_text(contiguous_dma(clear_rows(text)), encoding='utf8', newline='\n')
    if 'int (*sn_queue_screen)' not in (display / 'vmware_vga_dxvk.c').read_text('utf8'):
        stage_screen(qemu, display, windows=True)
    if 'surface->dxvk_surface->d3d9_length == surface->storage_bytes' not in (display / 'vmware_vga_vgpu9.c').read_text('utf8'):
        stage_vgpu9(qemu, display)


if __name__ == '__main__':
    prepare(Path(sys.argv[1]))
