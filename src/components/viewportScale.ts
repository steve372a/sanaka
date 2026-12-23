import type RFB from '@novnc/novnc';
import type { NoVncScaleMode } from './NoVncViewport';

// Save each display's native mouse coordinate mapping before stretching either axis.
type Mapping = { x?: (x: number) => number; y?: (y: number) => number };
const mappings = new WeakMap<RFB, Mapping>();
export function scaleGuestDisplay(target: HTMLDivElement, rfb: RFB, scaleMode: NoVncScaleMode) {
  const original = mappings.get(rfb) ?? {};
  mappings.set(rfb, original);
  const display = (rfb as RFB & {
    _display?: {
      _viewportLoc?: { w: number; h: number; x: number; y: number };
      scale?: number;
      absX?: (x: number) => number;
      absY?: (y: number) => number;
      viewportChangeSize?: (w: number, h: number) => void;
      resize?: (w: number, h: number) => void;
    };
    _screen?: HTMLDivElement;
  })._display;
  const screen = (rfb as RFB & { _screen?: HTMLDivElement })._screen;

  if (!display?._viewportLoc) return;
  original.x ??= display.absX;
  original.y ??= display.absY;

  const rect = target.getBoundingClientRect();
  const viewportWidth = display._viewportLoc.w || 0;
  const viewportHeight = display._viewportLoc.h || 0;

  if (viewportWidth <= 0 || viewportHeight <= 0 || rect.width <= 0 || rect.height <= 0) {
    return;
  }

  const scaleX = rect.width / viewportWidth;
  const scaleY = rect.height / viewportHeight;

  if (scaleMode === 'fit') {
    rfb.scaleViewport = true;
    if (original.x) display.absX = original.x;
    if (original.y) display.absY = original.y;
    if (screen) {
      screen.style.alignItems = 'center';
      screen.style.justifyContent = 'center';
      screen.style.overflow = 'hidden';
    }
    return;
  }

  rfb.scaleViewport = false;

  const canvas = target.querySelector('canvas') as HTMLCanvasElement | null;
  if (!canvas) return;

  if (scaleMode === 'native') {
    if (original.x) display.absX = original.x;
    if (original.y) display.absY = original.y;
    display.scale = 1;
    canvas.style.width = `${viewportWidth}px`;
    canvas.style.height = `${viewportHeight}px`;
    if (screen) {
      screen.style.alignItems = 'center';
      screen.style.justifyContent = 'center';
      screen.style.overflow = 'auto';
    }
    return;
  }

  display.scale = scaleX;
  canvas.style.width = `${rect.width}px`;
  canvas.style.height = `${rect.height}px`;
  display.absX = (x: number) => Math.trunc(x / scaleX + (display._viewportLoc?.x ?? 0));
  display.absY = (y: number) => Math.trunc(y / scaleY + (display._viewportLoc?.y ?? 0));
  if (screen) {
    screen.style.alignItems = 'stretch';
    screen.style.justifyContent = 'stretch';
    screen.style.overflow = 'hidden';
  }
}
