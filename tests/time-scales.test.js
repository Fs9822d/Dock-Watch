import test from 'node:test';
import assert from 'node:assert/strict';
import { TelemetryStore } from '../src/forensics/telemetry-store.js';
import {
  TIME_SCALES,
  computeTimeWindow,
  zoomScale,
  panWindow,
  queryWindowTelemetry,
} from '../src/utils/time-scales.js';

test('zoomScale steps between 45s and 7d and preserves panned midpoint', () => {
  const now = 1_700_000_000_000;

  // Live mode stays live when zooming out (+) or in (-)
  assert.deepEqual(zoomScale(0, null, +1, now), { scaleIndex: 1, windowEndMs: null });
  assert.deepEqual(zoomScale(0, null, -1, now), { scaleIndex: 0, windowEndMs: null });
  assert.deepEqual(zoomScale(TIME_SCALES.length - 1, null, +1, now), {
    scaleIndex: TIME_SCALES.length - 1,
    windowEndMs: null,
  });

  // Panned 24h window: zooming in (-) to 6h preserves the 24h window's midpoint
  const end24h = now - 24 * 60 * 60 * 1000;
  const mid24h = end24h - (24 * 60 * 60 * 1000) / 2;
  const zoomedIn = zoomScale(4, end24h, -1, now);
  assert.equal(zoomedIn.scaleIndex, 3); // 6h
  assert.equal(zoomedIn.windowEndMs, Math.round(mid24h + (6 * 60 * 60 * 1000) / 2));
});

test('panWindow steps backward and snaps back to live when reaching now', () => {
  const now = 1_700_000_000_000;
  const oneHour = 60 * 60 * 1000;

  const pannedBack = panWindow(2, null, -1, now);
  assert.equal(pannedBack, now - oneHour);

  const pannedForward = panWindow(2, pannedBack, +1, now);
  assert.equal(pannedForward, null);
});

test('computeTimeWindow and queryWindowTelemetry return bucketed values for non-raw scales', () => {
  const store = new TelemetryStore(':memory:');
  const now = Date.parse('2026-11-28T10:00:00Z');
  const win = computeTimeWindow(2, null, now); // 1h
  assert.equal(win.scale.id, '1h');
  assert.equal(win.isLive, true);

  store.record(
    { id: 'c1', name: 'web', image: 'nginx' },
    {
      timestamp: now - 10 * 60 * 1000,
      cpu: { percent: 55, onlineCpus: 2 },
      memory: { usageBytes: 100, rawUsageBytes: 100, limitBytes: 200, percent: 50 },
      storage: { blockReadBytes: 0, blockWriteBytes: 0 },
      network: { rxBytes: 10, txBytes: 20 },
    },
  );

  const result = queryWindowTelemetry(store, 'c1', 2, null, now);
  assert.equal(result.cpuValues.length, 45);
  assert.equal(result.summary.sampleCount, 1);
  assert.equal(result.summary.maxCpuPercent, 55);

  store.close();
});
