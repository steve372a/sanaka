import { expect, it } from 'vitest';
import type RFB from '@novnc/novnc';
import { countUpdates, cpuUsage, type DeviceSample } from './liveCounters';

it('counts complete pixel updates once across packets, skipping empty updates and restoring the decoder', () => {
  const decoder = {
    _fbWidth: 640, _fbHeight: 480, _handleDataRect: () => true,
    _framebufferUpdate: () => true
  };
  const original = { ...decoder };
  const stats = countUpdates(decoder as unknown as RFB)!;
  decoder._framebufferUpdate();
  decoder._handleDataRect(); decoder._handleDataRect();
  expect(stats.read()).toEqual([0,640,480]);
  decoder._framebufferUpdate(); decoder._framebufferUpdate();
  decoder._fbWidth = 800;
  expect(stats.read()).toEqual([1,800,480]);
  stats.dispose();
  expect(decoder._handleDataRect).toBe(original._handleDataRect);
  expect(decoder._framebufferUpdate).toBe(original._framebufferUpdate);
});

it('uses CPU time deltas only across matching samples', () => {
  const a: DeviceSample = {scope:'device', busy:200, total:500, memory:30};
  const b = {...a, busy:250, total:700};
  expect(cpuUsage(undefined,a)).toBeNull();
  expect(cpuUsage(a,b)).toBe(25);
  expect(cpuUsage(b,a)).toBeNull();
  expect(cpuUsage(a,{...b,scope:'app'})).toBeNull();
});
