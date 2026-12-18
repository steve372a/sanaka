import { fireEvent, render, screen, waitFor, cleanup } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { Snapshots } from './Snapshots';
import { resources } from '../i18n/resources';
import { getMessage } from '../lib/i18n';

vi.mock('../hooks/useT', () => ({useT: () => (key:string) => getMessage(resources['zh-CN'],key)}));
const snapshot = vi.fn();
const original = {showModal: HTMLDialogElement.prototype.showModal, close: HTMLDialogElement.prototype.close};
beforeEach(() => {
  vi.stubGlobal('electronAPI',{runtime:{snapshot}});
  Object.assign(HTMLDialogElement.prototype, {
    showModal(this:HTMLDialogElement){this.open=true;}, close(this:HTMLDialogElement){this.open=false;}
  });
});
afterEach(() => { cleanup(); Object.assign(HTMLDialogElement.prototype,original); vi.unstubAllGlobals(); snapshot.mockReset(); });

it('quick restore selects the latest compatible state and requires confirmation', async () => {
  snapshot.mockResolvedValue({ok:true,items:[{tag:'new',time:2000,compatible:false},{tag:'old',time:1000,compatible:true}]});
  const close=vi.fn();
  render(<Snapshots machineId="test" close={close}/>);
  fireEvent.click(await screen.findByText(/^快速恢复 ·/));
  expect(screen.getByText(/之后的改动会丢失/)).toBeVisible();
  fireEvent(window,new Event('android:back',{cancelable:true}));
  expect(close).not.toHaveBeenCalled();
  expect(snapshot).toHaveBeenCalledTimes(1);
  fireEvent.click(screen.getByText(/^快速恢复 ·/));
  fireEvent.click(screen.getByText('恢复'));
  await screen.findByText('已恢复到选定快照。');
  expect(snapshot).toHaveBeenLastCalledWith({machineId:'test',operation:'load',tag:'old'});
  fireEvent.click(screen.getAllByText('删除')[1]);
  fireEvent.click(screen.getByText('取消'));
  expect(snapshot).toHaveBeenCalledTimes(2);
});

it('keeps the dialog open while saving and surfaces storage errors', async () => {
  let finish!: (value: unknown)=>void;
  snapshot.mockResolvedValueOnce({ok:true,items:[]}).mockReturnValueOnce(new Promise(resolve=>{finish=resolve;}));
  const close=vi.fn();
  render(<Snapshots machineId="test" close={close}/>);
  fireEvent.click(await screen.findByText('创建快照'));
  expect(screen.getByText('关闭')).toBeDisabled();
  fireEvent(window,new Event('android:back',{cancelable:true}));
  expect(close).not.toHaveBeenCalled();
  finish({ok:false,error:'space'});
  await waitFor(()=>expect(screen.getByRole('alert')).toHaveTextContent('存储空间不足'));
});
