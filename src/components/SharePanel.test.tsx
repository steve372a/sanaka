import {act, cleanup, fireEvent, render, screen} from '@testing-library/react';
import {afterEach, beforeEach, expect, it, vi} from 'vitest';
import {SharePanel} from './SharePanel';
import {link} from './LinkSheet';

vi.mock('./LinkSheet', () => ({ Sheet: ({children}: {children: React.ReactNode}) => <div>{children}</div>, link: vi.fn() }));
const call = vi.mocked(link);
const click = async (name:string) => { await act(async () => {fireEvent.click(screen.getByRole('button',{name}));}); };
const advance = (n:number) => act(() => {vi.advanceTimersByTime(n);});
const confirm = () => screen.getByRole('button',{name:'启用虚拟磁盘共享'});
beforeEach(async () => {
  vi.useFakeTimers();
  call.mockReset().mockResolvedValueOnce(null).mockResolvedValue({drive:'unavailable'});
  await act(async () => {render(<SharePanel id="vm" close={()=>{}}/>);});
});
afterEach(()=>{cleanup();vi.useRealTimers();});

it('requires the full countdown after each failed handshake',async()=>{
  await click('开启共享');
  expect(screen.getByText('意想不到').tagName).toBe('STRONG');
  expect(screen.getAllByRole('listitem')).toHaveLength(4);
  advance(3000);expect(confirm()).toBeEnabled();
  await click('再次尝试');advance(2999);expect(confirm()).toBeDisabled();
  fireEvent.click(confirm());expect(call.mock.calls.map(x=>x[0])).toEqual(['shareStatus','shareProbe','shareProbe']);
  advance(1);call.mockResolvedValueOnce({drive:'usb',name:'disk'});await click('启用虚拟磁盘共享');
  expect(call).toHaveBeenLastCalledWith('shareDisk',{id:'vm',readonly:false});
});
it('cancels without mounting and ignores a pending retry',async()=>{
  await click('开启共享');let resolve!: (v:unknown)=>void;
  call.mockImplementationOnce(()=>new Promise(r=>{resolve=r;}));
  await click('再次尝试');await click('取消');await act(async()=>{resolve({drive:'ready'});});
  expect(call).toHaveBeenCalledTimes(3);expect(screen.getByText('开启共享')).toBeEnabled();
});
it('starts live sharing directly when the retry succeeds',async()=>{
  await click('开启共享');call.mockResolvedValueOnce({drive:'ready'}).mockResolvedValueOnce({drive:'S:',name:'shared',state:'idle'});
  await click('再次尝试');expect(call).toHaveBeenLastCalledWith('shareLive',{id:'vm',readonly:false});
  expect(screen.getByText(/实时共享 · S:/)).toBeInTheDocument();
});
it('keeps the drive visible until confirmed and allows retry after a failed detach',async()=>{
  const mounted={drive:'S:',name:'shared',state:'idle'};
  call.mockResolvedValueOnce({drive:'ready'}).mockResolvedValueOnce(mounted);
  await click('开启共享');
  let reject!: (reason:Error)=>void;
  call.mockImplementationOnce(()=>new Promise((_,r)=>{reject=r;})).mockResolvedValueOnce({...mounted,state:'offline'});
  await click('断开共享');
  expect(screen.getByText('正在同步并断开共享…')).toBeInTheDocument();
  expect(screen.queryByText('开启共享')).toBeNull();
  await act(async()=>{reject(Error('未能确认 S: 已卸载'));});
  expect(screen.getByText('未能确认 S: 已卸载')).toBeInTheDocument();
  call.mockResolvedValueOnce(null);await click('重试断开');
  expect(screen.getByText('开启共享')).toBeEnabled();
});
