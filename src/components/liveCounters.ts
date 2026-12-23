import type RFB from '@novnc/novnc';

type Decoder = RFB & {
  _framebufferUpdate(): boolean;
  _handleDataRect(): boolean;
  _fbWidth: number;
  _fbHeight: number;
};

// FramebufferUpdate may contain many rectangles, span packets or carry only a cursor.
// Observe only while visible and leave the decoder and render queue in charge of delivery.
export function countUpdates(rfb: RFB) {
  const client = rfb as Decoder;
  const rect = client._handleDataRect, update = client._framebufferUpdate;
  let frames = 0, pixels = false;
  if (!rect || !update) return;
  client._handleDataRect = function () {
    const complete = rect.call(this);
    if (complete) pixels = true;
    return complete;
  };
  client._framebufferUpdate = function () {
    const complete = update.call(this);
    if (complete) {
      if (pixels) frames++;
      pixels = false;
    }
    return complete;
  };
  return {
    read: (): [number, number, number] => [frames, client._fbWidth, client._fbHeight],
    dispose() { client._handleDataRect = rect; client._framebufferUpdate = update; }
  };
}

export type DeviceSample = { total: number; busy: number; memory: number | null; scope: 'device'|'idle'|'sanaka'|'app' };
export function cpuUsage(previous: DeviceSample | undefined, current: DeviceSample) {
  if (!previous || previous.scope !== current.scope) return null;
  const total = current.total - previous.total, used = current.busy - previous.busy;
  if (!Number.isFinite(total) || !Number.isFinite(used) || total <= 0 || used < 0) return null;
  return Math.min(100, 100 * used / total);
}
