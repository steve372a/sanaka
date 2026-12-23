import { cleanup, fireEvent, render } from '@testing-library/react';
import { createPortal } from 'react-dom';
import { afterEach, expect, it, vi } from 'vitest';
import { Sheet } from './LinkSheet';

afterEach(cleanup);

it('keeps the remote console open when Escape cancels a nested portal dialog', () => {
  HTMLDialogElement.prototype.showModal = vi.fn();
  HTMLDialogElement.prototype.close = vi.fn();
  const leave = vi.fn(), dismiss = vi.fn();
  render(<Sheet full close={leave}>
    {createPortal(<dialog className="child" onCancel={dismiss}/>, document.body)}
  </Sheet>);
  fireEvent(document.querySelector('.child')!, new Event('cancel', { cancelable: true }));
  expect(dismiss).toHaveBeenCalledOnce();
  expect(leave).not.toHaveBeenCalled();
  fireEvent(document.querySelector('.link-full')!, new Event('cancel', { cancelable: true }));
  expect(leave).toHaveBeenCalledOnce();
});
