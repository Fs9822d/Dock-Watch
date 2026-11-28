import React, { useState, useEffect, useRef, useCallback } from 'react';
import { Box, Text, useApp, useInput } from 'ink';
import { resolveDockerSocket } from '../client/socket-resolver.js';
import { DockerClient } from '../client/docker-client.js';
import { parseContainerStats } from '../telemetry/stats-parser.js';
import { TelemetryStore } from '../forensics/telemetry-store.js';
import { cleanContainerName } from '../utils/formatters.js';
import {
  POLL_INTERVAL_MS,
  STORAGE_REFRESH_INTERVAL_MS,
  RECONNECT_INTERVAL_MS,
  TELEMETRY_STORE_FLUSH_INTERVAL_MS,
  TELEMETRY_STORE_PRUNE_INTERVAL_MS,
  TELEMETRY_STORE_RETENTION_MS,
} from '../utils/constants.js';
import { Header } from './Header.jsx';
import { ContainerTable } from './ContainerTable.jsx';
import { DisconnectedView } from './DisconnectedView.jsx';
import { HistoryView } from './HistoryView.jsx';
import { Footer } from './Footer.jsx';
import {
  panWindow,
  queryWindowTelemetry,
  zoomScale,
} from '../utils/time-scales.js';

export function App({ cliSocketPath = null }) {
  const { exit } = useApp();

  const [status, setStatus] = useState('connecting'); // 'connecting' | 'connected' | 'disconnected'
  const [socketPath, setSocketPath] = useState(null);
  const [checkedPaths, setCheckedPaths] = useState([]);
  const [errorMsg, setErrorMsg] = useState(null);

  const [containers, setContainers] = useState([]);
  const [selectedIndex, setSelectedIndex] = useState(0);
  const [expandedId, setExpandedId] = useState(null);
  const [expandedTelemetry, setExpandedTelemetry] = useState(null);
  const [viewMode, setViewMode] = useState('live'); // 'live' | 'history'
  const [scaleIndex, setScaleIndex] = useState(0); // 0=45s, 1=15m, 2=1h, 3=6h, 4=24h, 5=7d
  const [windowEndMs, setWindowEndMs] = useState(null); // null = live
  const [historyContainers, setHistoryContainers] = useState([]);
  const [historySelectedIndex, setHistorySelectedIndex] = useState(0);
  const [historyTelemetry, setHistoryTelemetry] = useState(null);
  const [lastUpdated, setLastUpdated] = useState(null);
  const [countdown, setCountdown] = useState(2);

  // References to preserve data across polling ticks
  const clientRef = useRef(null);
  const storageCacheRef = useRef(new Map()); // containerId -> { sizeRw, sizeRootFs, lastFetched }
  const telemetryStoreRef = useRef(null);
  const isFetchingRef = useRef(false);
  const expandedIdRef = useRef(null);
  expandedIdRef.current = expandedId;
  const scaleIndexRef = useRef(0);
  scaleIndexRef.current = scaleIndex;
  const windowEndMsRef = useRef(null);
  windowEndMsRef.current = windowEndMs;
  const viewModeRef = useRef('live');
  viewModeRef.current = viewMode;
  const historySelectedIndexRef = useRef(0);
  historySelectedIndexRef.current = historySelectedIndex;
  const historySelectedIdRef = useRef(null);

  // Retrieve telemetry window for the currently expanded container
  const refreshExpandedHistory = useCallback((targetId, targetScaleIdx = scaleIndexRef.current, targetEndMs = windowEndMsRef.current) => {
    if (!targetId || !telemetryStoreRef.current) {
      setExpandedTelemetry(null);
      return;
    }

    try {
      const telemetry = queryWindowTelemetry(
        telemetryStoreRef.current,
        targetId,
        targetScaleIdx,
        targetEndMs,
      );
      setExpandedTelemetry(telemetry);
    } catch {
      setExpandedTelemetry(null);
    }
  }, []);

  // Retrieve recorded containers and telemetry window for HistoryView
  const refreshHistoryView = useCallback((targetIndex = historySelectedIndexRef.current, targetScaleIdx = scaleIndexRef.current, targetEndMs = windowEndMsRef.current) => {
    if (!telemetryStoreRef.current) {
      historySelectedIdRef.current = null;
      setHistoryContainers([]);
      setHistoryTelemetry(null);
      return;
    }

    try {
      const recorded = telemetryStoreRef.current.listContainers();
      setHistoryContainers(recorded);

      if (recorded.length === 0) {
        historySelectedIdRef.current = null;
        if (historySelectedIndexRef.current !== 0) {
          setHistorySelectedIndex(0);
        }
        setHistoryTelemetry(null);
        return;
      }

      const preferredId = historySelectedIdRef.current;
      const matchedIndex = preferredId
        ? recorded.findIndex((container) => container.id === preferredId)
        : -1;
      const resolvedIndex = matchedIndex !== -1
        ? matchedIndex
        : Math.max(0, Math.min(targetIndex, recorded.length - 1));

      if (resolvedIndex !== historySelectedIndexRef.current) {
        setHistorySelectedIndex(resolvedIndex);
      }

      const targetContainer = recorded[resolvedIndex];
      historySelectedIdRef.current = targetContainer.id;
      const telemetry = queryWindowTelemetry(
        telemetryStoreRef.current,
        targetContainer.id,
        targetScaleIdx,
        targetEndMs,
      );
      setHistoryTelemetry(telemetry);
    } catch {
      setHistoryTelemetry(null);
    }
  }, []);

  // Initialize or attempt connection
  const attemptConnection = useCallback(async () => {
    const resolution = resolveDockerSocket(cliSocketPath);
    setCheckedPaths(resolution.checkedPaths);

    if (!resolution.socketPath) {
      setStatus('disconnected');
      setErrorMsg(resolution.error || 'No valid Docker socket found.');
      setCountdown(2);
      return;
    }

    const client = new DockerClient(resolution.socketPath);
    const alive = await client.ping();

    if (alive) {
      clientRef.current = client;
      setSocketPath(resolution.socketPath);
      setStatus('connected');
      setErrorMsg(null);
    } else {
      setStatus('disconnected');
      setErrorMsg(`Socket exists at ${resolution.socketPath} but daemon failed health check ping.`);
      setCountdown(2);
    }
  }, [cliSocketPath]);

  // Primary Telemetry & Container Polling Loop
  const pollTelemetry = useCallback(async () => {
    if (!clientRef.current || isFetchingRef.current) return;
    isFetchingRef.current = true;

    try {
      const rawList = await clientRef.current.listContainers({ all: true });

      const updatedContainers = await Promise.all(
        rawList.map(async (raw) => {
          const id = raw.Id;
          const name = cleanContainerName(raw.Names);
          const image = raw.Image;
          const state = raw.State;
          const statusText = raw.Status;

          let parsedStats = null;
          // Only fetch live stats if container is active
          if (state === 'running') {
            try {
              const rawStats = await clientRef.current.getContainerStats(id);
              const cachedStorage = storageCacheRef.current.get(id) || {};
              parsedStats = parseContainerStats(rawStats, cachedStorage);

              telemetryStoreRef.current?.record(
                { id, name, image, state },
                parsedStats,
              );
            } catch {
              // Container might have stopped during fetch
              parsedStats = null;
            }
          }

          const container = {
            id,
            name,
            image,
            state,
            status: statusText,
            command: raw.Command,
            Ports: raw.Ports,
            stats: parsedStats,
          };

          if (state !== 'running') {
            try {
              telemetryStoreRef.current?.upsertContainer(container);
            } catch (error) {
              console.error('Failed to persist container metadata:', error.message);
            }
          }

          return container;
        })
      );

      setContainers(updatedContainers);
      setLastUpdated(new Date());

      if (expandedIdRef.current && windowEndMsRef.current === null) {
        refreshExpandedHistory(expandedIdRef.current);
      }
      if (viewModeRef.current === 'history' && windowEndMsRef.current === null) {
        refreshHistoryView();
      }
    } catch (err) {
      if (err.code === 'ENOENT' || err.code === 'ECONNREFUSED') {
        setStatus('disconnected');
        setErrorMsg(`Docker socket disconnected: ${err.message}`);
        setCountdown(2);
      }
    } finally {
      isFetchingRef.current = false;
    }
  }, [refreshExpandedHistory]);

  // Periodic Storage Size Fetch (Runs every 15s to minimize daemon disk I/O)
  const pollStorageSizes = useCallback(async () => {
    if (!clientRef.current) return;

    try {
      // Query containers with size=true
      const listWithSize = await clientRef.current.listContainers({ all: true, size: true });
      for (const item of listWithSize) {
        if (item.Id) {
          storageCacheRef.current.set(item.Id, {
            sizeRw: item.SizeRw ?? null,
            sizeRootFs: item.SizeRootFs ?? null,
            lastFetched: Date.now(),
          });
        }
      }
    } catch {
      // Non-fatal, storage size update skipped for this cycle
    }
  }, []);

  // Initial connection and telemetry database mount
  useEffect(() => {
    try {
      telemetryStoreRef.current = new TelemetryStore(undefined, {
        retentionMs: TELEMETRY_STORE_RETENTION_MS,
      });
      telemetryStoreRef.current.prune();
    } catch (error) {
      telemetryStoreRef.current = null;
      console.error('Failed to open telemetry database:', error.message);
    }

    const flushTimer = setInterval(() => {
      try {
        telemetryStoreRef.current?.flush();
      } catch (error) {
        console.error('Failed to flush telemetry:', error.message);
      }
    }, TELEMETRY_STORE_FLUSH_INTERVAL_MS);

    const pruneTimer = setInterval(() => {
      try {
        telemetryStoreRef.current?.prune();
      } catch (error) {
        console.error('Failed to prune telemetry:', error.message);
      }
    }, TELEMETRY_STORE_PRUNE_INTERVAL_MS);

    attemptConnection();

    return () => {
      clearInterval(flushTimer);
      clearInterval(pruneTimer);

      try {
        telemetryStoreRef.current?.close();
      } catch (error) {
        console.error('Failed to close telemetry database:', error.message);
      } finally {
        telemetryStoreRef.current = null;
      }
    };
  }, [attemptConnection]);

  // Sync expanded history when expanded container ID, scale, or window changes
  useEffect(() => {
    if (expandedId) {
      refreshExpandedHistory(expandedId, scaleIndex, windowEndMs);
    } else {
      setExpandedTelemetry(null);
    }
  }, [expandedId, scaleIndex, windowEndMs, refreshExpandedHistory]);

  // Sync HistoryView when active or when selection/scale/window changes
  useEffect(() => {
    if (viewMode === 'history') {
      refreshHistoryView(historySelectedIndex, scaleIndex, windowEndMs);
    }
  }, [viewMode, historySelectedIndex, scaleIndex, windowEndMs, refreshHistoryView]);

  // Telemetry Interval (1 second)
  useEffect(() => {
    if (status !== 'connected') return;

    pollTelemetry();
    pollStorageSizes();

    const telemetryTimer = setInterval(pollTelemetry, POLL_INTERVAL_MS);
    const storageTimer = setInterval(pollStorageSizes, STORAGE_REFRESH_INTERVAL_MS);

    return () => {
      clearInterval(telemetryTimer);
      clearInterval(storageTimer);
    };
  }, [status, pollTelemetry, pollStorageSizes]);

  // Reconnection Countdown Timer (When disconnected)
  useEffect(() => {
    if (status !== 'disconnected') return;

    const timer = setInterval(() => {
      setCountdown((prev) => {
        if (prev <= 1) {
          attemptConnection();
          return 2;
        }
        return prev - 1;
      });
    }, 1000);

    return () => clearInterval(timer);
  }, [status, attemptConnection]);

  // Keyboard navigation & controls
  useInput((input, key) => {
    if (input === 'q') {
      exit();
      return;
    }

    if (input === 'h') {
      setViewMode((prev) => (prev === 'live' ? 'history' : 'live'));
      return;
    }

    if (key.escape && viewMode === 'history') {
      setViewMode('live');
      return;
    }

    if (input === 'r') {
      if (viewMode === 'history') {
        refreshHistoryView(historySelectedIndex, scaleIndex, windowEndMs);
      } else if (status === 'disconnected') {
        attemptConnection();
      } else {
        pollTelemetry();
        pollStorageSizes();
      }
      return;
    }

    const canZoomOrPan = viewMode === 'history' || (status === 'connected' && expandedId !== null);
    if (canZoomOrPan) {
      if (input === '+' || input === '=') {
        const next = zoomScale(scaleIndex, windowEndMs, +1);
        setScaleIndex(next.scaleIndex);
        setWindowEndMs(next.windowEndMs);
        return;
      }
      if (input === '-' || input === '_') {
        const next = zoomScale(scaleIndex, windowEndMs, -1);
        setScaleIndex(next.scaleIndex);
        setWindowEndMs(next.windowEndMs);
        return;
      }
      if (key.leftArrow) {
        setWindowEndMs((prev) => panWindow(scaleIndex, prev, -1));
        return;
      }
      if (key.rightArrow) {
        setWindowEndMs((prev) => panWindow(scaleIndex, prev, +1));
        return;
      }
      if (input === '0') {
        setWindowEndMs(null);
        return;
      }
    }

    if (viewMode === 'history') {
      if (historyContainers.length === 0) return;
      if (key.upArrow) {
        const nextIndex = historySelectedIndex > 0 ? historySelectedIndex - 1 : historyContainers.length - 1;
        historySelectedIdRef.current = historyContainers[nextIndex]?.id ?? null;
        setHistorySelectedIndex(nextIndex);
      } else if (key.downArrow) {
        const nextIndex = historySelectedIndex < historyContainers.length - 1 ? historySelectedIndex + 1 : 0;
        historySelectedIdRef.current = historyContainers[nextIndex]?.id ?? null;
        setHistorySelectedIndex(nextIndex);
      }
      return;
    }

    if (status !== 'connected' || containers.length === 0) return;

    if (key.upArrow) {
      setSelectedIndex((prev) => (prev > 0 ? prev - 1 : containers.length - 1));
    } else if (key.downArrow) {
      setSelectedIndex((prev) => (prev < containers.length - 1 ? prev + 1 : 0));
    } else if (key.return || input === ' ') {
      const current = containers[selectedIndex];
      if (current) {
        setExpandedId((prev) => {
          const next = prev === current.id ? null : current.id;
          refreshExpandedHistory(next);
          return next;
        });
      }
    }
  });

  const runningCount = containers.filter((c) => c.state === 'running').length;

  return (
    <Box flexDirection="column" padding={1}>
      <Header
        socketPath={socketPath}
        isConnected={status === 'connected'}
        runningCount={runningCount}
        totalCount={containers.length}
      />

      {viewMode === 'history' ? (
        <HistoryView
          containers={historyContainers}
          selectedIndex={historySelectedIndex}
          telemetry={historyTelemetry}
        />
      ) : status === 'connecting' ? (
        <Box borderStyle="single" borderColor="cyan" padding={1} marginY={1} justifyContent="center">
          <Text color="cyan">🔍 Discovering Docker daemon socket...</Text>
        </Box>
      ) : status === 'disconnected' ? (
        <DisconnectedView
          checkedPaths={checkedPaths}
          countdown={countdown}
          error={errorMsg}
        />
      ) : (
        <ContainerTable
          containers={containers}
          selectedIndex={selectedIndex}
          expandedId={expandedId}
          telemetry={expandedTelemetry}
        />
      )}

      <Footer
        lastUpdated={lastUpdated}
        isConnected={status === 'connected'}
        viewMode={viewMode}
        hasExpanded={expandedId !== null}
      />
    </Box>
  );
}
