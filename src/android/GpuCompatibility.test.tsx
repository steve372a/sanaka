import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { GpuCompatibility, gpuSummary } from './GpuCompatibility';
import { native } from './platform';

vi.mock('./platform', () => ({ native: vi.fn() }));
beforeEach(() => {
  Object.assign(HTMLDialogElement.prototype, {
    showModal(this:HTMLDialogElement){this.open=true;},
    close(this:HTMLDialogElement){this.open=false;}
  });
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.clearAllMocks(); });

it('scores affirmative results only and warns without requiring a pass', () => {
  expect(gpuSummary({vulkan:false})).toMatchObject({score:0,note:expect.stringContaining('不支持')});
  expect(gpuSummary({vulkan:true,bc:false})).toMatchObject({score:10,note:expect.stringContaining('可能无法')});
  expect(gpuSummary({vulkan:true,device:true,shaders:true,srgb:true,blend:true,pixels:true,adapter:true,dxt:true,bc:true,clip:true}).score).toBe(100);
});
it('allows skipping and cancels the active probe on dismissal', () => {
  const close=vi.fn();
  const view=render(<GpuCompatibility close={close}/>);
  fireEvent.click(screen.getByText('跳过'));
  expect(close).toHaveBeenCalledOnce();
  expect(close).toHaveBeenCalledWith(false);
  expect(native).not.toHaveBeenCalled();
  vi.mocked(native).mockReturnValueOnce(new Promise(()=>{})).mockResolvedValue('');
  fireEvent.click(screen.getByText('开始测试'));
  expect(screen.getByRole('progressbar')).toBeTruthy();
  view.unmount();
  expect(native).toHaveBeenLastCalledWith('gpuCancel');
});
it('lists missing checks on a zero score and still allows completion',async()=>{
  vi.mocked(native).mockResolvedValue('{"vulkan":false}');
  const close=vi.fn();
  render(<GpuCompatibility close={close}/>);
  fireEvent.click(screen.getByText('开始测试'));
  await screen.findByText('兼容性测试结果',{}, {timeout:2500});
  expect(screen.getAllByLabelText('未通过')).toHaveLength(10);
  expect(close).not.toHaveBeenCalled();
  fireEvent.click(screen.getByText('完成'));
  expect(close).toHaveBeenCalledWith(true);
});
