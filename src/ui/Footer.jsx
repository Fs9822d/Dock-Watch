import React from 'react';
import { Box, Text } from 'ink';

export function Footer({ lastUpdated, isConnected, viewMode = 'live', hasExpanded = false }) {
  const timeStr = lastUpdated ? lastUpdated.toLocaleTimeString() : '-';

  return (
    <Box
      borderStyle="single"
      borderColor="gray"
      paddingX={1}
      justifyContent="space-between"
      marginTop={1}
    >
      <Box>
        <Text dimColor>Controls: </Text>
        {viewMode === 'history' ? (
          <>
            <Text bold color="cyan">↑/↓ </Text>
            <Text dimColor>Container  </Text>
            <Text bold color="cyan">+/- </Text>
            <Text dimColor>Zoom  </Text>
            <Text bold color="cyan">←/→ </Text>
            <Text dimColor>Pan  </Text>
            <Text bold color="cyan">0 </Text>
            <Text dimColor>Live  </Text>
            <Text bold color="cyan">h/Esc </Text>
            <Text dimColor>Back  </Text>
            <Text bold color="cyan">q </Text>
            <Text dimColor>Quit</Text>
          </>
        ) : (
          <>
            <Text bold color="cyan">↑/↓ </Text>
            <Text dimColor>Select  </Text>
            <Text bold color="cyan">Enter </Text>
            <Text dimColor>Expand  </Text>
            {hasExpanded && (
              <>
                <Text bold color="cyan">+/- </Text>
                <Text dimColor>Zoom  </Text>
                <Text bold color="cyan">←/→ </Text>
                <Text dimColor>Pan  </Text>
                <Text bold color="cyan">0 </Text>
                <Text dimColor>Live  </Text>
              </>
            )}
            <Text bold color="cyan">h </Text>
            <Text dimColor>History  </Text>
            <Text bold color="cyan">r </Text>
            <Text dimColor>Refresh  </Text>
            <Text bold color="cyan">q </Text>
            <Text dimColor>Quit</Text>
          </>
        )}
      </Box>

      {isConnected && (
        <Box>
          <Text dimColor>Last Sync: </Text>
          <Text color="gray">{timeStr}</Text>
        </Box>
      )}
    </Box>
  );
}
