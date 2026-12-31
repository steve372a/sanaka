// @vitest-environment node
import { afterEach, expect, it, vi } from 'vitest';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { WebAudioBridge } from './WebAudioBridge';

let dir, bridge;
afterEach(async () => {
  vi.useRealTimers();
  await bridge?.stop();
  if (dir) await fs.rm(dir, { recursive: true, force: true });
});

async function fixture() {
  dir = await fs.mkdtemp(path.join(os.tmpdir(), 'Sanaka audio '));
  const file = path.join(dir, 'web-audio.wav').split(path.sep).join('/');
  const command = vi.fn(async line => {
    if (line === 'info capture') return `[0]: Capturing audio(44100,16,2) to other.wav: 123 bytes\r\n[1]: Capturing audio(44100,16,2) to ${file}: 0 bytes\r\n`;
    return `warning: 'wavcapture' is deprecated`;
  });
  bridge = new WebAudioBridge({runtimeDir:dir, qmp:{humanMonitorCommand:command}});
  return {file, command};
}

it('shares a verified capture and releases only its own capture after the final listener leaves', async () => {
  const {file, command} = await fixture();
  vi.useFakeTimers();
  await Promise.all([bridge.start(), bridge.start()]);
  expect(command.mock.calls.map(([line]) => line)).toEqual([`wavcapture "${file}" audio0 44100 16 2`, 'info capture']);
  const chunks = [];
  const first = bridge.subscribe(chunk => chunks.push(chunk));
  const second = bridge.subscribe(() => {});
  await fs.writeFile(file, Buffer.concat([bridge.getStreamHeader(), Buffer.from([1, 2, 3, 4])]));
  await vi.advanceTimersByTimeAsync(200);
  await vi.waitFor(() => expect(Buffer.concat(chunks)).toEqual(Buffer.from([1, 2, 3, 4])));
  first();
  await vi.advanceTimersByTimeAsync(2000);
  expect(bridge.getState().enabled).toBe(true);
  second();
  await vi.advanceTimersByTimeAsync(2000);
  await bridge.pending;
  expect(command).toHaveBeenLastCalledWith('stopcapture 1');
  expect(bridge.getState().enabled).toBe(false);
  await expect(fs.stat(file)).rejects.toMatchObject({code:'ENOENT'});
});

it('does not report success on a monitor error and allows a later retry', async () => {
  const {command} = await fixture();
  command.mockResolvedValueOnce("audiodev 'audio0' not found").mockResolvedValueOnce('');
  await expect(bridge.start()).rejects.toThrow('not found');
  expect(bridge.getState().enabled).toBe(false);
  await bridge.start();
  expect(bridge.getState().enabled).toBe(true);
});
