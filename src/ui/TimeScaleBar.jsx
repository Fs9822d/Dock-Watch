import React from 'react';
import { Box, Text } from 'ink';
import { TIME_SCALES, formatWindowLabel } from '../utils/time-scales.js';

export function TimeScaleBar({ scaleIndex = 0, from, to, isLive = true, sampleCount = null }) {
  const windowLabel = from && to ? formatWindowLabel(from, to, isLive) : 'Live';

  return (
    <Box flexDirection="row" justifyContent="space-between" marginTop={1}>
      <Box>
        <Text dimColor>Scale: </Text>
        {TIME_SCALES.map((scale, idx) => {
          const active = idx === scaleIndex;
          return (
            <React.Fragment key={scale.id}>
              <Text
                bold={active}
                color={active ? 'black' : 'gray'}
                backgroundColor={active ? 'cyan' : undefined}
              >
                {active ? ` ${scale.label} ` : scale.label}
              </Text>
              {idx < TIME_SCALES.length - 1 && <Text dimColor> </Text>}
            </React.Fragment>
          );
        })}
      </Box>

      <Box>
        <Text bold color={isLive ? 'green' : 'yellow'}>
          {isLive ? '● LIVE' : `◷ ${windowLabel}`}
        </Text>
        {sampleCount !== null && (
          <Text dimColor> ({sampleCount} samples)</Text>
        )}
      </Box>
    </Box>
  );
}
