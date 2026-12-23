import type RFB from '@novnc/novnc';

type Update = (rgba: Uint8Array, hotX: number, hotY: number, width: number, height: number) => void;

// noVNC has no cursor-shape event. Keep its native image and hotspot whenever visible.
export function observeGuestCursor(rfb: RFB, onShape: (visible: boolean, ...args: Parameters<Update>) => void) {
  const client = rfb as RFB & { _updateCursor?: Update };
  const update = client._updateCursor?.bind(client);
  if (update) client._updateCursor = (rgba, hotX, hotY, width, height) => {
    update(rgba, hotX, hotY, width, height);
    const visible = width > 0 && height > 0 && rgba.some((value, i) => i % 4 === 3 && value !== 0);
    onShape(visible, rgba, hotX, hotY, width, height);
  };
}
