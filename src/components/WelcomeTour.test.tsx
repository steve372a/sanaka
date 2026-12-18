import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { resources } from '../i18n/resources';
import { WelcomeDialog } from './WelcomeDialog';

const store = { appMeta: { platform: 'win32' }, settings: { reduceMotion: false }, messages: resources['zh-CN'] };
vi.mock('../store/AppStore', () => ({ useAppStore: () => store }));
let frame: FrameRequestCallback | undefined;
let now = 0;
function advance(ms: number) {
  now += ms;
  act(() => frame?.(now));
}
function open() {
  const close = vi.fn();
  render(<WelcomeDialog open onClose={close}/>);
  return close;
}
beforeEach(() => {
  now = 0;
  store.appMeta.platform = 'win32';
  store.settings.reduceMotion = false;
  vi.spyOn(document, 'hidden', 'get').mockReturnValue(false);
  vi.spyOn(performance, 'now').mockImplementation(() => now);
  vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => { frame = cb; return 1; });
  vi.stubGlobal('cancelAnimationFrame', () => { frame = undefined; });
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it('plays seven chapters over 30 visible seconds, loops and stops when closed', () => {
  open();
  const current = () => document.querySelector('.welcome-tour')?.getAttribute('data-scene');
  expect(current()).toBe('devices');
  for (const [ms, name] of [[4000,'cpu'],[4000,'gpu'],[5000,'share'],[4500,'drag'],[4000,'snapshot'],[4000,'remote']] as const) {
    advance(ms);
    expect(current()).toBe(name);
  }
  advance(4499);
  expect(current()).toBe('remote');
  advance(1);
  expect(current()).toBe('devices');
  cleanup();
  expect(frame).toBeUndefined();
});

it('fades the entire stage through scene changes and the loop seam', () => {
  open();
  const stage = document.querySelector<HTMLElement>('.welcome-tour__stage')!;
  expect(stage.style.opacity).toBe('0');
  for (const length of [4000, 4000, 5000, 4500, 4000, 4000, 4500]) {
    advance(175);
    expect(stage.style.opacity).toBe('0.5');
    advance(length - 525);
    expect(stage.style.opacity).toBe('1');
    advance(175);
    expect(stage.style.opacity).toBe('0.5');
    advance(175);
    expect(stage.style.opacity).toBe('0');
  }
  advance(175);
  expect(stage.style.opacity).toBe('0.5');
});

it('plays without media controls and preserves playback while hidden', () => {
  open();
  const tour = document.querySelector('.welcome-tour')!;
  expect(tour.querySelector('button, input, progress, [role="progressbar"], video[controls]')).toBeNull();
  expect(tour.textContent).not.toMatch(/\d:\d\d/);
  advance(17500);
  advance(600);
  const hidden = vi.spyOn(document, 'hidden', 'get');
  hidden.mockReturnValue(true);
  fireEvent(document, new Event('visibilitychange'));
  advance(12000);
  hidden.mockReturnValue(false);
  fireEvent(document, new Event('visibilitychange'));
  advance(1000);
  expect(screen.getByText('双向拖拽文件')).toBeInTheDocument();
  advance(2400);
  expect(document.querySelector('.welcome-tour')).toHaveAttribute('data-scene', 'snapshot');
});

it.each([['android','手指也能当鼠标'],['darwin','自由调整画面'],['linux','自由调整画面']])('shows supported controls on %s with reduced motion', (platform, label) => {
  store.appMeta.platform = platform;
  store.settings.reduceMotion = true;
  const close = open();
  expect(screen.queryByText('至下个版本不再提醒')).toBeNull();
  advance(18000);
  expect(screen.getByText(label)).toBeInTheDocument();
  fireEvent(window, new Event('android:back', { cancelable: true }));
  expect(close).toHaveBeenCalledTimes(1);
});
