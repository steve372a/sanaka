import RFB from '@novnc/novnc';

// noVNC 1.7 exposes no public refresh command. Keep its protocol details here.
function requestFrame(client: RFB) {
  const { _sock, _fbWidth, _fbHeight } = client as RFB & {
    _sock?: { readyState: string }; _fbWidth?: number; _fbHeight?: number;
  };
  const messages = (RFB as typeof RFB & { messages?: {
    fbUpdateRequest: (socket: unknown, incremental: boolean, x: number, y: number, w: number, h: number) => void;
  } }).messages;
  if (!_fbWidth || !_fbHeight || _sock?.readyState !== 'open') return;
  // RFC 6143 §7.5.3. Rebuild this viewer's copy even if the guest is now idle.
  messages?.fbUpdateRequest?.(_sock, false, 0, 0, _fbWidth, _fbHeight);
}

export function watchWebDisplay(client: RFB, target: HTMLElement, port: number) {
  let shared = false;
  let timer: number | undefined;
  let last = -Infinity;
  let disposed = false;
  function schedule(delay: number) {
    window.clearTimeout(timer);
    if (disposed || document.hidden) return;
    timer = window.setTimeout(() => {
      if (disposed || document.hidden) return;
      requestFrame(client);
      last = performance.now();
      if (shared) schedule(5000);
    }, Math.max(delay, last + 500 - performance.now()));
  }
  const resume = () => schedule(100);
  const off = window.sanakaWebAPI?.onDisplayViewers?.(port, count => {
    if (shared === (count > 1)) return;
    shared = count > 1;
    // One final refresh when the other viewer leaves, then stop polling.
    schedule(250);
  });
  window.addEventListener('focus', resume);
  window.addEventListener('pageshow', resume);
  document.addEventListener('visibilitychange', resume);
  target.addEventListener('contextrestored', resume, true);
  return () => {
    disposed = true;
    window.clearTimeout(timer);
    off?.();
    window.removeEventListener('focus', resume);
    window.removeEventListener('pageshow', resume);
    document.removeEventListener('visibilitychange', resume);
    target.removeEventListener('contextrestored', resume, true);
  };
}
