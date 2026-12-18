// @vitest-environment node
import { expect, it } from 'vitest';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { prepare, request, updateClipboard } from './FileTransfer';
import { folder, stop as stopShare } from './SharedDirectory';

const pc = { system: { arch: 'x86_64', machine_type: 'pc-q35-9.2' }, network: { enabled: true, mode: 'user' } };
const runtime = { getMachineState: () => ({ status: 'running' }) };
it('uses a private per-boot channel, respects pause and separates clipboard consent from dragging', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'Sanaka VM '));
  const boots = [];
  const call = (action) => request({ action, id: 'first' }, {}, runtime);
  try {
    const channels = [];
    for (const id of ['first', 'second']) {
      const boot = await prepare({ ...pc, id }, dir, {}, () => {});
      boots.push(boot);
      const file = boot.args[1].split('path=')[1];
      const marker = await fs.readFile(file, 'utf8');
      expect(marker).toMatch(/^SanakaFiles:\d+-[a-f0-9]{48}$/);
      const [port, secret] = marker.split(':')[1].split('-');
      channels.push({ port, secret });
      expect(boot.args.join(' ')).not.toContain(secret);
      await boot.clearFile();
      await expect(fs.stat(file)).rejects.toThrow();
    }
    const poll = (i = 0) => fetch(`http://127.0.0.1:${channels[0].port}/poll`, {
      headers: { 'X-Sanaka': channels[i].secret, Connection: 'close' }
    });
    expect((await poll(1)).status).toBe(403);
    expect(await (await poll()).text()).toBe('noclip');
    expect(await call('filesStatus')).toEqual({ connected: true, clipboard: false });
    expect(await call('filesPaste')).toBe(false);
    updateClipboard('first', true);
    expect(await (await poll()).text()).toBe('');
    await call('filesStop');
    expect((await poll()).status).toBe(403);
    expect(await call('filesStatus')).toBeNull();
    await call('filesStart');
    expect((await poll()).ok).toBe(true);
    boots[0].dispose();
    expect(await call('filesStatus')).toBeNull();
  } finally {
    for (const boot of boots) boot.dispose();
    await fs.rm(dir, { recursive: true, force: true });
  }
});

it('does not attach PC firmware to unsupported guests or guests without user networking', async () => {
  expect(await prepare({ ...pc, network: { enabled: false } })).toBeNull();
  expect(await prepare({ ...pc, system: { arch: 'arm' } })).toBeNull();
});

it('keeps the drive channel authenticated and separate from drag, clipboard and other VMs', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'Sanaka Drive '));
  const id = 'drive-test';
  const boot = await prepare({ ...pc, id }, dir, {}, () => {}, true);
  try {
    const marker = await fs.readFile(boot.args[1].split('path=')[1], 'utf8');
    expect(marker).toMatch(/^SanakaDrive:\d+-[a-f0-9]{48}$/);
    const [port, secret] = marker.split(':')[1].split('-');
    const get = (route, key) => fetch(`http://127.0.0.1:${port}/${route}`, {
      headers: { 'X-Sanaka': key, Connection: 'close' }
    });
    expect((await get('drive', 'wrong')).status).toBe(403);
    expect((await get('poll', secret)).status).toBe(403);
    await request({id, action:'filesStop'}, {}, runtime);
    expect(await (await get('drive', secret)).text()).toBe('-');
    expect(await folder({id,action:'shareStatus'})).toBeNull();
    await expect(folder({id,action:'shareOpen'})).rejects.toThrow('尚未连接');
  } finally {
    stopShare(id);
    boot.dispose();
    await fs.rm(dir, { recursive: true, force: true });
  }
});
