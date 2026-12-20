import { createApiClient } from '../network/client';
import type { PlatformSource, SystemEvent } from './types';

export interface TelemetryConfig {
  /** The base API url for ingestion */
  apiUrl: string;
  /** The auth token retrieval function */
  getToken: () => Promise<string | null>;
  /** The active environment of the application node */
  environment: 'production' | 'staging' | 'development';
  /** Max time in milliseconds to hold logs in memory before flushing */
  flushIntervalMs: number;
  /** Max number of events to hold in memory before forcing a flush */
  maxBufferSize?: number;
}

export function createTelemetryClient(config: TelemetryConfig) {
  let eventBuffer: SystemEvent[] = [];
  let flushTimer: ReturnType<typeof setTimeout> | null = null;
  const maxBufferSize = config.maxBufferSize || 50;

  // Initialize the dedicated internal API client for telemetry ingestion
  const apiClient = createApiClient(config.apiUrl, config.getToken);

  /**
   * Internal mechanism to safely transmit the batched array buffer.
   * Traps all transport exceptions to avoid crashing the host process.
   */
  const flush = async () => {
    if (eventBuffer.length === 0) return;

    const payloadChunk = [...eventBuffer];
    eventBuffer = []; // Reset immediately to capture incoming logs

    if (flushTimer) {
      clearTimeout(flushTimer);
      flushTimer = null;
    }

    try {
      // POST payloadChunk to unified ingestion endpoint
      await apiClient.post('/api/telemetry/ingest', { events: payloadChunk });
    } catch (err) {
      // TELEMETRY FAILURE BOUNDARY:
      // We explicitly swallow network errors here. A broken telemetry node
      // MUST NEVER interrupt the host application's primary processing threads.
      // In advanced implementations, we might stash these in IndexedDB/AsyncStorage 
      // for a retry loop.
      console.warn('[Telemetry Client] Failed to flush event buffer to ingestion API.', err);
    }
  };

  /** Internal queue dispatcher */
  const pushEvent = (event: Omit<SystemEvent, 'eventId' | 'timestamp' | 'environment'>) => {
    const fullEvent: SystemEvent = {
      ...event,
      eventId: crypto.randomUUID(),
      timestamp: new Date().toISOString(),
      environment: config.environment,
    };

    eventBuffer.push(fullEvent);

    if (eventBuffer.length >= maxBufferSize) {
      // Force an immediate background flush if limits reached
      void flush();
    } else if (!flushTimer) {
      // Schedule the flush window
      flushTimer = setTimeout(() => {
        void flush();
      }, config.flushIntervalMs);
    }
  };

  return {
    logInfo: (platform: PlatformSource, message: string, attributes?: Record<string, unknown>) => {
      pushEvent({
        platform,
        severity: 'INFO',
        payload: { message, ...attributes },
      });
    },

    logError: (
      platform: PlatformSource,
      error: Error | unknown,
      attributes?: Record<string, unknown>,
      trackingId?: string
    ) => {
      pushEvent({
        platform,
        severity: 'ERROR',
        trackingId,
        payload: {
          errorMessage: error instanceof Error ? error.message : String(error),
          stack: error instanceof Error ? error.stack : undefined,
          ...attributes,
        },
      });
    },

    logSecurityViolation: (
      platform: PlatformSource,
      actorId: string,
      action: string,
      coordinates?: { latitude: number; longitude: number }
    ) => {
      pushEvent({
        platform,
        severity: 'SECURITY_VIOLATION',
        actorId,
        payload: {
          action,
          coordinates,
        },
      });
    },

    /** Explicitly forces a synchronous-like flush (useful on app unmount/exit) */
    forceFlush: async () => flush(),
  };
}
