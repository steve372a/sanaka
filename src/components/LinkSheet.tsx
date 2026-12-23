import { useEffect, useRef, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { android, native } from '../android/platform';
import './connections.css';

type Request = Record<string, unknown>;
declare global {
  interface Window {
    sanakaLink?: {
      call: (request: Request) => Promise<unknown>;
      subscribeAudio?: (cb: (value: Uint8Array | 'ready' | 'lost' | 'off' | 'unsupported') => void) => () => void;
      subscribe: (cb: (s: string) => void) => () => void;
      files: (
        fn: (e: { id: string; message: string; progress?: { done: number; total: number } }) => void
      ) => () => void;
      paths: (files: File[]) => string[];
      windows: boolean;
      onUsbChange?: (cb: () => void) => () => void;
      caption: (action: string) => void;
      onMaximized: (callback: (maximized: boolean) => void) => () => void;
    };
  }
}
export async function link<T>(action: string, fields: Request = {}): Promise<T> {
  const request = { ...fields, action };
  return android
    ? JSON.parse(await native('remote', { request }))
    : ((await window.sanakaLink!.call(request)) as T);
}
export function Sheet({
  children,
  close,
  workspace = false,
  full = false
}: {
  children: ReactNode;
  close: () => void;
  workspace?: boolean;
  full?: boolean;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const el = ref.current!;
    el.showModal();
    const back = (e: Event) => {
      e.stopImmediatePropagation();
      e.preventDefault();
      el.dispatchEvent(new Event('cancel', { cancelable: true }));
    };
    window.addEventListener('android:back', back, true);
    return () => {
      el.close();
      window.removeEventListener('android:back', back, true);
    };
  }, []);
  return createPortal(
    <dialog
      className={workspace ? 'remote-workspace' : 'link-sheet' + (full ? ' link-full' : '')}
      ref={ref}
      onCancel={(e) => {
        // React also delivers cancel from a child dialog rendered via a portal.
        if (e.target !== e.currentTarget) return;
        e.preventDefault();
        close();
      }}
    >
      {children}
    </dialog>,
    document.body
  );
}
