import { type RefObject, useEffect, useState } from 'react';
import { link } from './LinkSheet';
import type { NoVncViewportHandle } from './NoVncViewport';

type Point = { x: number; y: number };
type Notice = { message: string; progress?: { done: number; total: number } };
function point(e: MouseEvent): Point | null {
  const r = document.querySelector('.console-viewport canvas')?.getBoundingClientRect();
  if (
    !r ||
    !r.width ||
    !r.height ||
    e.clientX < r.left ||
    e.clientX >= r.right ||
    e.clientY < r.top ||
    e.clientY >= r.bottom
  )
    return null;
  return { x: (e.clientX - r.left) / r.width, y: (e.clientY - r.top) / r.height };
}
export function ConsoleTransfers({ id, view, onToolsChange }: {
  id: string; view: RefObject<NoVncViewportHandle | null>; onToolsChange?: (connected: boolean) => void;
}) {
  const [notice, setNotice] = useState<Notice | null>(null);
  useEffect(() => {
    const api = window.sanakaLink;
    if (!api) return;
    let live = true,
      connected = false,
      clipboard = false,
      timeout = 0,
      source: Point | null = null,
      origin: Point | null = null;
    let probe: Point | null = null;
    let rejected: Point | null = null;
    let checkedAt = 0;
    let exporting = false;
    let gesture = 0;
    function setExportCursor(active: boolean) {
      exporting = active;
      document.documentElement.classList.toggle('sanaka-drag-out', active);
    }
    function show(info: Notice) {
      clearTimeout(timeout);
      setNotice(info);
      if (!info.progress) timeout = window.setTimeout(() => setNotice(null), 3500);
    }
    const off = api.files((e) => {
      if (e.id === id) show(e);
    });
    const check = () =>
      void link<{ connected: boolean; clipboard: boolean } | null>('filesStatus', { id })
        .then((t) => {
          if (!live) return;
          connected = !!t?.connected;
          onToolsChange?.(connected);
          clipboard = !!t?.clipboard;
        })
        .catch(() => {
          connected = false;
          if (live) onToolsChange?.(false);
        });
    check();
    const timer = setInterval(check, 1000);
    function target(e: DragEvent) {
      if (!connected || !(e.target instanceof HTMLCanvasElement) || document.querySelector('dialog[open]')) return null;
      return point(e);
    }
    function denied(p: Point) {
      return rejected?.x === p.x && rejected.y === p.y;
    }
    function resetHover() {
      probe = rejected = null;
      checkedAt = 0;
    }
    function over(e: DragEvent) {
      if (!e.dataTransfer?.types.includes('Files')) return;
      e.preventDefault();
      const p = target(e);
      if (!p) {
        resetHover();
        e.dataTransfer.dropEffect = 'none';
        return;
      }
      // Never wait for a round trip to advertise copy. A rejection only
      // applies to its exact point. filesDrop rechecks the release position.
      e.dataTransfer.dropEffect = denied(p) ? 'none' : 'copy';
      if (probe || Date.now() - checkedAt < 100) return;
      probe = p;
      void link<boolean>('filesHover', { id, ...p })
        .then((ok) => {
          if (probe === p) rejected = ok ? null : p;
        })
        .catch(() => {})
        .finally(() => {
          if (probe === p) {
            probe = null;
            checkedAt = Date.now();
          }
        });
    }
    function leave(e: DragEvent) {
      if (e.relatedTarget === null) resetHover();
    }
    function drop(e: DragEvent) {
      if (!e.dataTransfer?.types.includes('Files')) return;
      e.preventDefault();
      const p = target(e);
      const allowed = p && !denied(p);
      resetHover();
      if (!connected && e.target instanceof HTMLCanvasElement) {
        show({ message: '双向拖拽未连接，请在「更多 → 文件共享与双向拖拽」中查看状态' });
        return;
      }
      if (!p || !allowed) return;
      const paths = api!.paths(Array.from(e.dataTransfer.files));
      void link<boolean>('filesDrop', { id, paths, ...p }).then((sent) => {
        if (live && !sent) show({ message: '未能传输，请放到虚拟机桌面或文件夹的空白处' });
      }).catch(() =>
        show({ message: '未能传输，请检查文件名和读取权限' })
      );
    }
    function down(e: MouseEvent) {
      source = null;
      origin = null;
      if (connected && e.isTrusted && e.button === 0 && e.target instanceof HTMLCanvasElement) {
        source = point(e);
        origin = { x: e.clientX, y: e.clientY };
      }
    }
    function move(e: MouseEvent) {
      if (
        !source ||
        !origin ||
        !e.isTrusted ||
        !(e.buttons & 1) ||
        (e.type !== 'mouseout' && point(e)) ||
        Math.hypot(e.clientX - origin.x, e.clientY - origin.y) < 8
      )
        return;
      if (exporting) return;
      setExportCursor(true);
      const token = ++gesture;
      const pos = source;
      source = null;
      // Cancel the guest shell's local move, keeping the original selection.
      view.current?.sendKey(0xff1b);
      // A native drag can consume the physical mouseup. Finish noVNC's
      // capture first so the guest and the overlay do not keep the button down.
      if (!api!.windows) {
        const capture = document.getElementById('noVNC_mouse_capture_elem');
        if (capture && capture.style.display !== 'none') {
          capture.dispatchEvent(new MouseEvent('mouseup', {
            bubbles: true, cancelable: true, clientX: e.clientX, clientY: e.clientY, button: 0, buttons: 0
          }));
        }
      }
      void link('filesDrag', { id, ...pos }).catch(() => {
        if (live && gesture === token) show({ message: '未能拖出文件，请检查电脑上的目标文件夹' });
      }).finally(() => {
        if (live && gesture === token) setExportCursor(false);
      });
    }
    function outside(e: MouseEvent) {
      if (e.relatedTarget === null) move(e);
    }
    function up(e?: MouseEvent) {
      if (e && (!e.isTrusted || e.button !== 0)) return;
      if (exporting) {
        if (!api!.windows) void link('filesCancelDrag', { id }).catch(() => {});
        setExportCursor(false);
      }
      source = null;
      origin = null;
    }
    function key(e: KeyboardEvent) {
      if (e.key === 'Escape') up();
      if (
        !connected ||
        !clipboard ||
        !e.ctrlKey ||
        e.code !== 'KeyV' ||
        e.altKey ||
        e.shiftKey ||
        document.querySelector('dialog[open]') ||
        !(document.activeElement instanceof HTMLCanvasElement)
      )
        return;
      e.preventDefault();
      e.stopImmediatePropagation();
      if (e.repeat) return;
      void link<boolean>('filesPaste', { id })
        .then((sent) => {
          if (live && !sent) view.current?.paste();
        })
        .catch(() => show({ message: '文件粘贴未完成，请检查连接' }));
    }
    window.addEventListener('dragover', over, true);
    window.addEventListener('dragleave', leave, true);
    window.addEventListener('drop', drop, true);
    window.addEventListener('mousedown', down, true);
    window.addEventListener('mousemove', move, true);
    window.addEventListener('mouseout', outside, true);
    window.addEventListener('mouseup', up, true);
    window.addEventListener('keydown', key, true);
    return () => {
      live = false;
      onToolsChange?.(false);
      up();
      resetHover();
      off();
      clearTimeout(timeout);
      clearInterval(timer);
      window.removeEventListener('dragover', over, true);
      window.removeEventListener('dragleave', leave, true);
      window.removeEventListener('drop', drop, true);
      window.removeEventListener('mousedown', down, true);
      window.removeEventListener('mousemove', move, true);
      window.removeEventListener('mouseout', outside, true);
      window.removeEventListener('mouseup', up, true);
      window.removeEventListener('keydown', key, true);
    };
  }, [id, view, onToolsChange]);
  if (!notice?.message) return null;
  const { message, progress } = notice;
  const percent = progress?.total
    ? Math.min(99, Math.floor((progress.done / progress.total) * 100))
    : undefined;
  return (
    <div className="transfer-notice" role="status">
      <div>
        {message}
        {percent != null && ` · ${percent}%`}
      </div>
      {progress && <progress aria-label="文件传输" value={percent} max="100" />}
    </div>
  );
}
