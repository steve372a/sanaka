import { act, cleanup, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { ConsoleTransfers } from './ConsoleTransfers';

vi.mock('@novnc/novnc', () => ({ default: class {} }));
afterEach(() => {
  cleanup();
  delete window.sanakaLink;
});

it('shows the prohibited drop effect silently, accepts verified targets and displays real byte progress', async () => {
  let notify!: Parameters<NonNullable<Window['sanakaLink']>['files']>[0];
  const call = vi.fn(async (request: Record<string, unknown>) => {
    if (request.action === 'filesStatus') return { connected: true };
    if (request.action === 'filesHover') return Number(request.x) > 0.5;
    return true;
  });
  window.sanakaLink = {
    windows: true,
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
