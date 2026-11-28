import { TELEMETRY_STORE_RETENTION_MS } from './constants.js';

export const TIME_SCALES = [
  { id: '45s', label: '45s', durationMs: 45 * 1000, isRaw: true },
  { id: '15m', label: '15m', durationMs: 15 * 60 * 1000, isRaw: false },
  { id: '1h', label: '1h', durationMs: 60 * 60 * 1000, isRaw: false },
  { id: '6h', label: '6h', durationMs: 6 * 60 * 60 * 1000, isRaw: false },
  { id: '24h', label: '24h', durationMs: 24 * 60 * 60 * 1000, isRaw: false },
  { id: '7d', label: '7d', durationMs: 7 * 24 * 60 * 60 * 1000, isRaw: false },
];

export function computeTimeWindow(scaleIndex, windowEndMs = null, now = Date.now()) {
  const safeIndex = Math.max(0, Math.min(scaleIndex, TIME_SCALES.length - 1));
  const scale = TIME_SCALES[safeIndex];
  const isLive = windowEndMs === null || windowEndMs === undefined;
  const to = isLive ? now : Math.min(windowEndMs, now);
  const from = to - scale.durationMs;

  return { scaleIndex: safeIndex, scale, from, to, isLive };
}

/**
 * Zoom out (+1) or zoom in (-1), preserving the midpoint of a panned past window.
 */
export function zoomScale(scaleIndex, windowEndMs, direction, now = Date.now()) {
  const currentIdx = Math.max(0, Math.min(scaleIndex, TIME_SCALES.length - 1));
  const nextIdx = Math.max(0, Math.min(TIME_SCALES.length - 1, currentIdx + direction));

  if (nextIdx === currentIdx) {
    return { scaleIndex: currentIdx, windowEndMs };
  }

  if (windowEndMs === null || windowEndMs === undefined) {
    return { scaleIndex: nextIdx, windowEndMs: null };
  }

  const currentScale = TIME_SCALES[currentIdx];
  const nextScale = TIME_SCALES[nextIdx];
  const currentMid = windowEndMs - currentScale.durationMs / 2;
  const nextEnd = Math.round(currentMid + nextScale.durationMs / 2);

  if (nextEnd >= now - 1000) {
    return { scaleIndex: nextIdx, windowEndMs: null };
  }

  return { scaleIndex: nextIdx, windowEndMs: nextEnd };
}

/**
 * Pan backward (-1) or forward (+1) by one window step.
 */
export function panWindow(
  scaleIndex,
  windowEndMs,
  direction,
  now = Date.now(),
  retentionMs = TELEMETRY_STORE_RETENTION_MS,
) {
  const safeIdx = Math.max(0, Math.min(scaleIndex, TIME_SCALES.length - 1));
  const scale = TIME_SCALES[safeIdx];
  const step = scale.durationMs;

  if (direction < 0) {
    const currentEnd = windowEndMs ?? now;
    const minEnd = now - retentionMs + scale.durationMs;
    const nextEnd = Math.max(minEnd, currentEnd - step);
    return nextEnd;
  }

  if (windowEndMs === null || windowEndMs === undefined) {
    return null;
  }

  const nextEnd = windowEndMs + step;
  if (nextEnd >= now - 1000) {
    return null;
  }

  return nextEnd;
}

function formatShortDateTime(ms) {
  const d = new Date(ms);
  const month = d.toLocaleString('en-US', { month: 'short' });
  const day = d.getDate();
  const hh = String(d.getHours()).padStart(2, '0');
  const mm = String(d.getMinutes()).padStart(2, '0');
  return { date: `${month} ${day}`, time: `${hh}:${mm}` };
}

export function formatWindowLabel(from, to, isLive) {
  if (isLive) return 'Live';

  const start = formatShortDateTime(from);
  const end = formatShortDateTime(to);

  if (start.date === end.date) {
    return `${start.date} ${start.time} – ${end.time}`;
  }
  return `${start.date} ${start.time} – ${end.date} ${end.time}`;
}

export function formatRelativeTime(timestampMs, now = Date.now()) {
  if (!timestampMs) return 'never';
  const diffSec = Math.max(0, Math.floor((now - timestampMs) / 1000));
  if (diffSec < 60) return `${diffSec}s ago`;
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr}h ago`;
  const diffDay = Math.floor(diffHr / 24);
  return `${diffDay}d ago`;
}

/**
 * Query either raw samples (45s scale) or bucketed history (15m..7d) plus window summary.
 */
export function queryWindowTelemetry(store, containerId, scaleIndex, windowEndMs = null, now = Date.now()) {
  const win = computeTimeWindow(scaleIndex, windowEndMs, now);
  if (!store || !containerId) {
    return {
      ...win,
      cpuValues: [],
      memValues: [],
      summary: null,
    };
  }

  const summary = store.queryWindowSummary(containerId, { from: win.from, to: win.to });

  if (win.scale.isRaw) {
    const raw = win.isLive
      ? store.queryHistory(containerId, { limit: 45 })
      : store.queryHistory(containerId, { from: win.from, to: win.to, limit: 45 });

    return {
      ...win,
      cpuValues: raw.map((s) => s.cpuPercent),
      memValues: raw.map((s) => s.memoryPercent),
      summary,
    };
  }

  const buckets = store.queryBucketedHistory(containerId, {
    from: win.from,
    to: win.to,
    buckets: 45,
  });

  if (summary.sampleCount === 0) {
    return {
      ...win,
      cpuValues: [],
      memValues: [],
      summary,
    };
  }

  return {
    ...win,
    cpuValues: buckets.map((b) => b.avgCpuPercent),
    memValues: buckets.map((b) => b.avgMemoryPercent),
    summary,
  };
}
