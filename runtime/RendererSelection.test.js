// @vitest-environment node
import { expect, it, vi } from 'vitest';
import { selectRenderer } from './RendererSelection';

const auto = {gpu:'vmvga',renderer:'auto'};
it('benchmarks both on every boot, including a change in the fastest adapter',async () => {
  const scores=[45,21,14,18];
  const probe=vi.fn(async()=>scores.shift());
  const logs=[];
  expect(await selectRenderer(auto,'win32','vmvga/qemu.exe',logs,probe)).toBe('opengl');
  expect(await selectRenderer(auto,'win32','vmvga/qemu.exe',logs,probe)).toBe('default');
  expect(probe.mock.calls.map(c=>c[1])).toEqual(['default','opengl','default','opengl']);
  expect(logs).toHaveLength(2);
  expect(auto.renderer).toBe('auto');
});
it('discards failed probes and reports when neither passes',async () => {
  const scores=[Infinity,21,20,Infinity,Infinity,Infinity];
  const run=()=>selectRenderer(auto,'win32','qemu.exe',[],async()=>scores.shift());
  expect(await run()).toBe('opengl');
  expect(await run()).toBe('default');
  await expect(run()).rejects.toThrow(/3D 渲染器/);
});
it('leaves manual, non-VMVGA and legacy machines alone',async () => {
  const probe=vi.fn();
  for(const renderer of [undefined,'default','opengl']) {
    expect(await selectRenderer({...auto,renderer},'win32','qemu.exe',[],probe)).toBe(renderer || 'default');
  }
  expect(await selectRenderer({...auto,gpu:'std'},'win32','qemu.exe',[],probe)).toBe('default');
  expect(probe).not.toHaveBeenCalled();
});
