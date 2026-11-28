import React from 'react';
import { Box, Text } from 'ink';
import { formatBytes, formatPercent, truncate } from '../utils/formatters.js';
import { formatRelativeTime } from '../utils/time-scales.js';
import { Histogram } from './Histogram.jsx';
import { TimeScaleBar } from './TimeScaleBar.jsx';

export function HistoryView({
  containers = [],
  selectedIndex = 0,
  telemetry = null,
}) {
  if (!containers || containers.length === 0) {
    return (
      <Box
        borderStyle="single"
        borderColor="yellow"
        padding={1}
        marginY={1}
        justifyContent="center"
      >
        <Text color="yellow">
          No historical telemetry recorded in SQLite yet.
        </Text>
      </Box>
    );
  }

  const selected = containers[selectedIndex] || containers[0];
  const cpuValues = telemetry?.cpuValues || [];
  const memValues = telemetry?.memValues || [];
  const summary = telemetry?.summary;
  const totalCpus = summary?.onlineCpus || 1;
  const hasSamples = summary && summary.sampleCount > 0;

  const cpuBadge = hasSamples
    ? `Avg ${formatPercent(summary.avgCpuPercent)} | Peak ${formatPercent(summary.maxCpuPercent)}`
    : null;

  const memBadge = hasSamples && summary.memoryLimitBytes
    ? `Peak ${formatBytes(summary.maxMemoryUsageBytes)} / ${formatBytes(summary.memoryLimitBytes)}`
    : null;

  const emptyMsg = 'No samples recorded in this time window';

  return (
    <Box flexDirection="column">
      {/* Recorded Containers List */}
      <Box
        flexDirection="column"
        borderStyle="single"
        borderColor="cyan"
        paddingX={1}
        marginTop={1}
      >
        <Box justifyContent="space-between" marginBottom={0}>
          <Text bold color="cyan">Recorded Containers (7-Day SQLite Store)</Text>
          <Text dimColor>{containers.length} total</Text>
        </Box>

        {containers.map((c, idx) => {
          const isSelected = idx === selectedIndex;
          return (
            <Box key={c.id} flexDirection="row" justifyContent="space-between">
              <Box>
                <Text bold={isSelected} color={isSelected ? 'cyan' : 'white'}>
                  {isSelected ? '▶ ' : '  '}
                  {truncate(c.name, 26)}
                </Text>
                <Text dimColor> ({c.id.slice(0, 12)})</Text>
                {c.image && <Text dimColor>  {truncate(c.image, 28)}</Text>}
              </Box>
              <Text dimColor>last seen {formatRelativeTime(c.lastSeen)}</Text>
            </Box>
          );
        })}
      </Box>

      {/* Selected Container Historical Inspector */}
      {selected && (
        <Box
          flexDirection="column"
          borderStyle="single"
          borderColor="blue"
          paddingX={1}
          marginTop={1}
        >
          <Box justifyContent="space-between">
            <Box>
              <Text bold color="yellow">History Inspector: </Text>
              <Text bold color="white">{selected.name}</Text>
              <Text dimColor> ({selected.id.slice(0, 12)})</Text>
            </Box>
            {hasSamples && (
              <Text dimColor>
                RX: {formatBytes(summary.latestNetworkRxBytes)} | TX: {formatBytes(summary.latestNetworkTxBytes)} | Disk R/W: {formatBytes(summary.latestBlockReadBytes)}/{formatBytes(summary.latestBlockWriteBytes)}
              </Text>
            )}
          </Box>

          <TimeScaleBar
            scaleIndex={telemetry?.scaleIndex ?? 0}
            from={telemetry?.from}
            to={telemetry?.to}
            isLive={telemetry?.isLive ?? true}
            sampleCount={summary?.sampleCount ?? 0}
          />

          <Histogram
            title="CPU Utilization History"
            values={cpuValues}
            badge={cpuBadge}
            emptyMessage={emptyMsg}
            height={2}
            max={totalCpus * 100}
          />
          <Histogram
            title="Memory Utilization History"
            values={memValues}
            badge={memBadge}
            emptyMessage={emptyMsg}
            height={2}
          />
        </Box>
      )}
    </Box>
  );
}
