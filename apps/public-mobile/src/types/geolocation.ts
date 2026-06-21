/**
 * Geolocation Type Definitions — Phase 14.1
 *
 * Strict coordinate structures matching our core schema expectations.
 * Used across the location hook, map screen, and API telemetry pipeline.
 */

/** Raw hardware GPS fix from the device sensor. */
export interface DeviceCoordinates {
  latitude: number;
  longitude: number;
  /** Horizontal accuracy in meters. Lower = better GPS lock. */
  accuracy: number;
  /** Device altitude in meters above sea level, if available. */
  altitude: number | null;
  /** UTC timestamp of the GPS fix (milliseconds since epoch). */
  timestamp: number;
}

/** Permission state machine for location access. */
export type LocationPermissionStatus =
  | 'undetermined'
  | 'foreground_only'
  | 'foreground_and_background'
  | 'denied';

/** The full state emitted by the useRealtimeLocation hook. */
export interface RealtimeLocationState {
  /** Current permission level granted by the user. */
  permissionStatus: LocationPermissionStatus;
  /** Latest coordinates from the hardware sensor. Null until first fix. */
  coordinates: DeviceCoordinates | null;
  /** Whether the background location task is actively running. */
  isBackgroundActive: boolean;
  /** Human-readable error string if anything goes wrong. */
  error: string | null;
}

/** Lead marker data for the map overlay. */
export interface LeadMarkerData {
  id: string;
  latitude: number;
  longitude: number;
  /** Display label (e.g., listing title or prospect name). */
  label: string;
  /** Listing category for icon differentiation. */
  category: 'real_estate' | 'vehicle';
}
