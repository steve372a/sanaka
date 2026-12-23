import { afterEach, expect, it, vi } from 'vitest';
import { RemoteAudio } from './remoteAudio';

afterEach(() => vi.unstubAllGlobals());

it('keeps stereo alignment across packet boundaries and discards old data on mute', () => {
  const played: Float32Array[][] = [];
  const close = vi.fn(async () => {});
  vi.stubGlobal('AudioContext', class {
    currentTime = 0;
    state = 'running';
    close = close;
    createBuffer(channels: number, frames: number, rate: number) {
      const samples = Array.from({ length: channels }, () => new Float32Array(frames));
      return { duration: frames / rate, getChannelData: (ch: number) => samples[ch], samples };
    }
    createBufferSource() {
      return { buffer: { samples: [] }, connect() {}, start() { played.push(this.buffer.samples); } };
    }
  });
  const player = new RemoteAudio(() => { throw Error('unexpected failure'); });
  const bytes = new Uint8Array(1920);
  bytes.set([0, 128, 0, 64]);
  player.start();
  player.push(bytes.subarray(0, 3));
  expect(played).toHaveLength(0);
  player.push(bytes.subarray(3));
  expect(played[0][0][0]).toBe(-1);
  expect(played[0][1][0]).toBe(0.5);
  player.push(bytes.subarray(0, 1));
  player.setMuted(true);
  player.push(bytes);
  expect(played).toHaveLength(1);
  player.setMuted(false);
  player.push(bytes);
  expect(played[1][1][0]).toBe(0.5);
  player.push(new Uint8Array(1920 * 200));
  expect(played.length).toBeLessThan(17);
  player.close();
  expect(close).toHaveBeenCalledTimes(2);
});
