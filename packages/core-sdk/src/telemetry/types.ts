/**
 * Structured System Event Contracts
 * 
 * Defines the telemetry schema envelopes for distributed event collection,
 * high-throughput structured logging, and real-time telemetry pipelines.
 */

export type EnvironmentStatus = 'production' | 'staging' | 'development';
export type PlatformSource = 'portal' | 'public-web' | 'public-mobile' | 'core-cron';
export type SeverityLevel = 'INFO' | 'WARN' | 'ERROR' | 'SECURITY_VIOLATION';

export interface SystemEvent {
  /** Unique identifier for the telemetry event */
  eventId: string;
  /** ISO 8601 timestamp of when the event occurred */
  timestamp: string;
  /** The execution environment */
  environment: EnvironmentStatus;
  /** The platform node that generated the event */
  platform: PlatformSource;
  /** Log severity level */
  severity: SeverityLevel;
  /** Optional active user or service identifier */
  actorId?: string;
  /** Optional network failure trace matching the API tracking identifiers */
  trackingId?: string;
  /** Free-form structured business or error attributes */
  payload: Record<string, unknown>;
}
