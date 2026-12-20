import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { native } from './platform';
import { CoreAllocation } from './CoreAllocation';

vi.mock('./platform',()=>({native:vi.fn()}));
afterEach(()=>{cleanup();vi.resetAllMocks();});
const sample = {cpus:[1,3,9].map(id=>({id,khz:0})),grouped:false,mode:'high',preview:[1,3,9],manual:[],actual:[1,3,9],verified:true};

it('uses actual IDs, prevents empty masks and waits for confirmation',async()=>{
  const close=vi.fn();
  vi.mocked(native).mockResolvedValueOnce(JSON.stringify(sample)).mockRejectedValueOnce(new Error('系统拒绝'))
    .mockResolvedValueOnce(JSON.stringify({...sample,manual:[1,9]}));
  render(<CoreAllocation id="machine-3" close={close}/>);
  const boxes=await screen.findAllByRole('checkbox');
  expect(screen.queryByText('打开应用信息')).toBeNull();
  expect(boxes).toHaveLength(3);
  for(const box of boxes) fireEvent.click(box);
  expect(screen.getByText('应用')).toBeDisabled();
  fireEvent.click(screen.getByLabelText('CPU 1'));
  fireEvent.click(screen.getByLabelText('CPU 9'));
  fireEvent.click(screen.getByText('应用'));
  await screen.findByText('系统拒绝');
  expect(close).not.toHaveBeenCalled();
  expect(native).toHaveBeenLastCalledWith('coreAllocation',{id:'machine-3',manual:'1,9'});
  fireEvent.click(screen.getByText('应用'));
  await waitFor(()=>expect(close).toHaveBeenCalledOnce());
});

it('opens Android app info only on request and explains how to get there if blocked',async()=>{
  vi.mocked(native).mockResolvedValueOnce(JSON.stringify(sample)).mockRejectedValueOnce(new Error('blocked'));
  render(<CoreAllocation/>);
  await screen.findByText('省电');
  expect(native).toHaveBeenCalledOnce();
  fireEvent.click(screen.getByText('打开应用信息'));
  expect(native).toHaveBeenLastCalledWith('batterySettings');
  expect(await screen.findByRole('alert')).toHaveTextContent('查看电池设置');
});

it('previews the range returned by the phone after selecting a profile',async()=>{
  vi.mocked(native).mockResolvedValueOnce(JSON.stringify(sample)).mockResolvedValueOnce(JSON.stringify({...sample,mode:'eco',preview:[9]}));
  render(<CoreAllocation/>);
  fireEvent.click(await screen.findByText('省电'));
  expect(await screen.findByText('可能使用的核心 · 1 / 3')).toBeInTheDocument();
  expect(screen.getByLabelText('CPU 9 可用')).toBeInTheDocument();
  expect(native).toHaveBeenLastCalledWith('coreAllocation',{id:undefined,mode:'eco'});
});
