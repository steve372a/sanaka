import { StrictMode } from 'react';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { resources } from '../i18n/resources';
import { claimWelcomeForSession } from '../lib/welcomeSession';
import { StartupWelcome } from './StartupWelcome';

const store = { settings: { welcomeDismissedVersion: '' }, appMeta: { version: '1' }, persistSettings: vi.fn() };
vi.mock('../store/AppStore', () => ({ useAppStore: () => ({ ...store, messages: resources['zh-CN'] }) }));
vi.mock('../lib/welcomeSession', async importOriginal => ({
  ...await importOriginal<typeof import('../lib/welcomeSession')>(), claimWelcomeForSession: vi.fn()
}));

const key = 'sanaka.tools.welcome';
function launch() {
  vi.mocked(claimWelcomeForSession).mockReturnValue(false).mockReturnValueOnce(true);
  return render(<StrictMode><StartupWelcome /></StrictMode>);
}
beforeEach(() => {
  vi.useFakeTimers();
  Object.assign(HTMLDialogElement.prototype, {
    showModal(this: HTMLDialogElement) { this.open = true; },
    close(this: HTMLDialogElement) { this.open = false; }
  });
  window.electronAPI = { app: {} } as typeof window.electronAPI;
  store.settings.welcomeDismissedVersion = '';
  vi.spyOn(document, 'hidden', 'get').mockReturnValue(false);
});
afterEach(() => {
  cleanup();
  localStorage.removeItem(key);
  delete window.SanakaNative;
  vi.restoreAllMocks();
  vi.useRealTimers();
});

it('queues Tools after the version welcome, counts only foreground time and persists permanent dismissal', () => {
  const view = launch();
  expect(screen.getByText('欢迎使用 Sanaka')).toBeInTheDocument();
  expect(screen.queryByRole('dialog')).toBeNull();
  act(() => vi.advanceTimersByTime(8000));
  fireEvent.click(screen.getByText('至下个版本不再提醒'));
  expect(store.persistSettings).toHaveBeenCalledWith(expect.objectContaining({ welcomeDismissedVersion: '1' }));
  expect(screen.queryByRole('alertdialog')).toBeNull();
  expect(screen.getByText(/双向拖拽/)).toBeInTheDocument();
  expect(document.querySelectorAll('.sky-cloud')).toHaveLength(4);
  const button = screen.getByText(/永久关闭/);
  act(() => vi.advanceTimersByTime(2500));
  const hidden = vi.spyOn(document, 'hidden', 'get');
  hidden.mockReturnValue(true);
  fireEvent(document, new Event('visibilitychange'));
  act(() => vi.advanceTimersByTime(9000));
  hidden.mockReturnValue(false);
  fireEvent(document, new Event('visibilitychange'));
  act(() => vi.advanceTimersByTime(2999));
  expect(button).toBeDisabled();
  act(() => vi.advanceTimersByTime(1));
  expect(button).toBeEnabled();
  fireEvent.click(button);
  expect(localStorage.getItem(key)).toBe('never');
  view.unmount();
  launch();
  fireEvent.click(screen.getByText('关闭'));
  expect(screen.queryByRole('dialog')).toBeNull();
});

it('allows immediate normal close and unlocks only after a full mobile cycle', () => {
  window.SanakaNative = { read: k => localStorage.getItem(k) ?? '', write: (k,v) => { localStorage.setItem(k,v); return true; }, post: vi.fn(), mac: vi.fn() };
  store.settings.welcomeDismissedVersion = '1';
  const view = launch();
  expect(screen.getByRole('dialog')).toHaveAccessibleName('欢迎使用 Sanaka 增强功能');
  expect(document.querySelectorAll('.sky-cloud')).toHaveLength(3);
  expect(screen.queryByText(/双向拖拽/)).toBeNull();
  fireEvent.click(screen.getByText('关闭'));
  act(() => vi.advanceTimersByTime(9000));
  expect(localStorage.getItem(key)).toBeNull();
  view.unmount();
  const retry = launch();
  expect(screen.getByText(/永久关闭/)).toBeDisabled();
  act(() => vi.advanceTimersByTime(5500));
  expect(localStorage.getItem(key)).toBe('seen');
  fireEvent(window, new Event('android:back', { cancelable: true }));
  expect(screen.queryByRole('dialog')).toBeNull();
  retry.unmount();
  launch();
  expect(screen.getByText('永久关闭')).toBeEnabled();
});
