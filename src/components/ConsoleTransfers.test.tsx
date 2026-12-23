import { act, cleanup, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { ConsoleTransfers } from './ConsoleTransfers';

vi.mock('@novnc/novnc', () => ({ default: class {} }));
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  delete window.sanakaLink;
});

it('hands the pointer to the OS, then cancels a pending export on physical release or Escape', async () => {
  const events = vi.spyOn(window, 'addEventListener');
  const call = vi.fn(async (q: Record<string,unknown>) => {
    if (q.action === 'filesStatus') return {connected:true,clipboard:false};
    if (q.action === 'filesDrag') return new Promise(() => {});
    return true;
  });
  window.sanakaLink = {windows:false,caption:vi.fn(),onMaximized:vi.fn(),call,
    subscribe:()=>()=>{},files:()=>()=>{},paths:()=>[]};
  const {container,unmount} = render(<div className="console-viewport">
    <canvas /><div id="noVNC_mouse_capture_elem" />
    <ConsoleTransfers id="vm" view={{current:null}} />
  </div>);
  await act(async () => {});
  const canvas = container.querySelector('canvas')!;
  canvas.getBoundingClientRect = () => new DOMRect(0,0,100,100);
  const capture = container.querySelector('#noVNC_mouse_capture_elem')!;
  const release = vi.fn();
  capture.addEventListener('mouseup',release);
  // jsdom has no trusted device, so drive the registered listeners directly.
  const mouse = (type:string, x:number) => {
    const fn = events.mock.calls.find(([name,,capture]) => name === type && capture === true)![1] as EventListener;
    fn({type,clientX:x,clientY:50,button:0,buttons:1,target:canvas,isTrusted:true} as unknown as MouseEvent);
  };
  for (const stop of ['release','escape','unmount']) {
    call.mockClear();
    mouse('mousedown',20);
    mouse('mousemove',50);
    expect(call).not.toHaveBeenCalled();
    mouse('mousemove',104);
    expect(call.mock.calls.map(([q])=>q.action)).toEqual(['filesDrag']);
    expect(call).toHaveBeenCalledWith({action:'filesDrag',id:'vm',x:0.2,y:0.5});
    if (stop === 'release') mouse('mouseup',105);
    if (stop === 'escape') window.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape'}));
    if (stop === 'unmount') unmount();
    expect(call.mock.calls.map(([q])=>q.action)).toEqual(['filesDrag','filesCancelDrag']);
    expect(document.documentElement.classList.contains('sanaka-drag-out')).toBe(false);
  }
  expect(release).toHaveBeenCalledTimes(3);
});

it.each([true, false])('checks drop targets and displays real byte progress (Windows shell %s)', async (windows) => {
  let notify!: Parameters<NonNullable<Window['sanakaLink']>['files']>[0];
  const call = vi.fn(async (request: Record<string, unknown>) => {
    if (request.action === 'filesStatus') return { connected: true };
    if (request.action === 'filesHover') return Number(request.x) > 0.5;
    return true;
  });
  window.sanakaLink = {
    windows,
    caption: vi.fn(),
    onMaximized: vi.fn(),
    call,
    subscribe: () => () => {},
    files: (cb) => {
      notify = cb;
      return () => {};
    },
    paths: () => ['test.txt']
  };
  const { container } = render(
    <div className="console-viewport">
      <canvas />
      <ConsoleTransfers id="vm" view={{ current: null }} />
    </div>
  );
  const canvas = container.querySelector('canvas')!;
  canvas.getBoundingClientRect = () => ({
    left: 0,
    top: 0,
    width: 100,
    height: 100,
    right: 100,
    bottom: 100,
    x: 0,
    y: 0,
    toJSON: () => ({})
  });
  async function drag(x: number, type = 'dragover') {
    const e = new MouseEvent(type, { clientX: x, clientY: 50, bubbles: true, cancelable: true });
    const dataTransfer = { types: ['Files'], files: [], dropEffect: '' };
    Object.defineProperty(e, 'dataTransfer', { value: dataTransfer });
    await act(async () => {
      canvas.dispatchEvent(e);
    });
    return dataTransfer.dropEffect;
  }
  await act(async () => {});
  await drag(22);
  expect(await drag(22)).toBe('none');
  await drag(22, 'drop');
  expect(call.mock.calls.some(([q]) => q.action === 'filesDrop')).toBe(false);
  expect(screen.queryByRole('alert')).toBeNull();
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(await drag(73)).toBe('copy');
  expect(await drag(87)).toBe('copy');
  expect(await drag(73)).toBe('copy');
  expect(await drag(75)).toBe('copy');
  await drag(94, 'drop');
  expect(call).toHaveBeenCalledWith({ action: 'filesDrop', id: 'vm', paths: ['test.txt'], x: 0.94, y: 0.5 });
  act(() => notify({ id: 'vm', message: '正在准备文件…', progress: { done: 0, total: 0 } }));
  expect(screen.getByRole('progressbar')).not.toHaveAttribute('value');
  act(() => notify({ id: 'vm', message: '传输中', progress: { done: 64, total: 256 } }));
  expect(screen.getByRole('progressbar')).toHaveAttribute('value', '25');
  act(() => notify({ id: 'vm', message: '已完成' }));
  expect(screen.queryByRole('progressbar')).toBeNull();
});
