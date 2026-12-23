// @vitest-environment node
import { expect, it, vi } from 'vitest';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { DragOffer, parseOffer } from './DragOffer';
import { macDrag, writePromise, linuxDrag } from './NativeDrag';

function list(...rows) {
  return parseOffer(Buffer.from(rows.map(([kind,name]) => `${kind} ${Buffer.from(name).toString('base64')}\n`).join('')),
    n => !!n && n !== '.' && n !== '..' && !/[\\\n]/.test(n));
}
function selection() {
  const controller = new AbortController();
  return {...list(['d 0','资料'], ['f 0','资料/空'], ['f 4','资料/文档'], ['f 2','A']),
    read:vi.fn(async (index,offset,n) => Buffer.alloc(n,index)), signal:controller.signal,
    close:vi.fn(() => controller.abort())};
}
it('rejects duplicate, orphaned, malformed and escaping names', () => {
  for (const name of ['../bad','bad\nrow','/bad','missing/child','a','A/file']) {
    expect(() => list(['f 0','A'],['f 1',name])).toThrow();
  }
  expect(() => list(['d 1','A'])).toThrow();
  expect(() => parseOffer(Buffer.from('f 1 /w==\n'), () => true)).toThrow();
});
it('expires a stalled guest and releases the active offer', async () => {
  vi.useFakeTimers();
  try {
    const transfer = {notify:vi.fn(),wakePollers:vi.fn()};
    const offer = transfer.offer = new DragOffer(transfer,0,0,()=>true);
    const expired = expect(offer.ready).rejects.toThrow();
    vi.advanceTimersByTime(30000);
    await expired;
    expect(transfer.offer).toBeNull();
    expect(offer.signal.aborted).toBe(true);
  } finally { vi.useRealTimers(); }
});
it('fulfills separate Finder promises at the actual renamed destinations', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(),'sanaka-test-'));
  const offer = selection();
  try {
    let deliver;
    const bridge = {begin:(_,json,cb) => {
      expect(JSON.parse(json)).toEqual([{name:'资料',dir:true},{name:'A',dir:false}]);
      deliver = (index,name) => new Promise(resolve => cb(index,path.join(dir,name),resolve));
      return 7;
    }, end:vi.fn()};
    macDrag(offer,{getNativeWindowHandle:()=>Buffer.alloc(8)},bridge);
    expect(offer.read).not.toHaveBeenCalled();
    expect(await deliver(1,'A 2')).toBe(true);
    expect(bridge.end).not.toHaveBeenCalled();
    expect(await deliver(0,'资料 2')).toBe(true);
    expect(await fs.readFile(path.join(dir,'资料 2','空'))).toHaveLength(0);
    expect(await fs.readFile(path.join(dir,'资料 2','文档'))).toEqual(Buffer.alloc(4,2));
    expect(await fs.readFile(path.join(dir,'A 2'))).toEqual(Buffer.alloc(2,3));
    expect(bridge.end).toHaveBeenCalledWith(7);
  } finally { offer.close(); await fs.rm(dir,{recursive:true,force:true}); }
});
it('keeps existing files and rolls back incomplete folders', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(),'sanaka-test-'));
  const offer = selection();
  try {
    const file = path.join(dir,'A');
    await fs.writeFile(file,'original');
    await expect(writePromise(offer,1,file)).rejects.toMatchObject({code:'EEXIST'});
    offer.read.mockRejectedValueOnce(Error('disconnected'));
    await expect(writePromise(offer,0,path.join(dir,'folder'))).rejects.toThrow('disconnected');
    expect(await fs.readFile(file,'utf8')).toBe('original');
    expect(await fs.readdir(dir)).toEqual(['A']);
  } finally { await fs.rm(dir,{recursive:true,force:true}); }
});
it('cancels Finder without reading the VM', () => {
  const offer = selection();
  const bridge = {begin:vi.fn(()=>9),end:vi.fn()};
  macDrag(offer,{getNativeWindowHandle:()=>Buffer.alloc(8)},bridge);
  bridge.begin.mock.calls[0][2](-1);
  expect(offer.read).not.toHaveBeenCalled();
  expect(bridge.end).toHaveBeenCalledWith(9);
});
it('reports a missing FUSE helper before handing files to Electron', async () => {
  const offer = selection();
  const startDrag = vi.fn();
  await expect(linuxDrag(offer,{webContents:{startDrag}}, {},path.join(os.tmpdir(),'missing-sanaka-drag-helper'))).rejects.toThrow();
  expect(offer.close).toHaveBeenCalledWith(expect.stringContaining('FUSE'));
  expect(startDrag).not.toHaveBeenCalled();
});
