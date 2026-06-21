import { useState, useEffect, useCallback } from 'react';
import * as Location from 'expo-location';
import * as TaskManager from 'expo-task-manager';
import type {
  DeviceCoordinates,
  LocationPermissionStatus,
  RealtimeLocationState,
} from '../types/geolocation';

// ============================================================================
// BACKGROUND TASK REGISTRATION
// ============================================================================

/**
 * Unique identifier for the background location task.
 * TaskManager uses this string to associate the native background service
 * with our JavaScript callback. Must be registered at the module scope
 * (outside any component) per Expo requirements.
 */
const BACKGROUND_LOCATION_TASK = 'kiraylink-background-location';

/**
 * Module-level event bus for broadcasting background GPS fixes
 * into the React component tree. The hook subscribes to this;
 * the TaskManager callback publishes to it.
 */
type LocationSubscriber = (coords: DeviceCoordinates) => void;
let _subscriber: LocationSubscriber | null = null;

/**
 * TaskManager task definition — runs in the native background process.
 * Receives periodic GPS updates even when the app is suspended.
 */
TaskManager.defineTask(BACKGROUND_LOCATION_TASK, async ({ data, error }) => {
  if (error) {
    console.error(`[Background Location Task] Error: ${error.message}`);
    return;
  }

  if (data) {
    const { locations } = data as { locations: Location.LocationObject[] };
    const latest = locations[locations.length - 1];

    if (latest && _subscriber) {
      _subscriber({
        latitude: latest.coords.latitude,
        longitude: latest.coords.longitude,
        accuracy: latest.coords.accuracy ?? 0,
        altitude: latest.coords.altitude,
        timestamp: latest.timestamp,
      });
    }
  }
});

// ============================================================================
// THE HOOK
// ============================================================================

/**
 * useRealtimeLocation
 *
 * Custom React hook for strict permission orchestration and real-time
 * hardware GPS coordinate streaming via expo-location.
 *
 * Permission flow:
 *   1. Request foreground location permission.
 *   2. If foreground granted, request background location permission.
 *   3. If background granted, start the background tracking task.
 *   4. Always start a foreground watcher for immediate UI updates.
 *
 * @param enableBackground — Whether to attempt background tracking registration.
 *                           Defaults to true for agent field screens.
 */
export function useRealtimeLocation(enableBackground = true): RealtimeLocationState {
  const [state, setState] = useState<RealtimeLocationState>({
    permissionStatus: 'undetermined',
    coordinates: null,
    isBackgroundActive: false,
    error: null,
  });

  // -----------------------------------------------------------------------
  // Permission orchestration
  // -----------------------------------------------------------------------

  const requestPermissions = useCallback(async (): Promise<LocationPermissionStatus> => {
    try {
      // Step 1: Foreground permission
      const fg = await Location.requestForegroundPermissionsAsync();

      if (fg.status !== 'granted') {
        return 'denied';
      }

      if (!enableBackground) {
        return 'foreground_only';
      }

      // Step 2: Background permission (requires foreground first)
      const bg = await Location.requestBackgroundPermissionsAsync();

      if (bg.status === 'granted') {
        return 'foreground_and_background';
      }

      return 'foreground_only';
    } catch {
      return 'denied';
    }
  }, [enableBackground]);

  // -----------------------------------------------------------------------
  // Background task lifecycle
  // -----------------------------------------------------------------------

  const startBackgroundTracking = useCallback(async () => {
    const isRegistered = await TaskManager.isTaskRegisteredAsync(BACKGROUND_LOCATION_TASK);

    if (isRegistered) {
      // Already running — avoid duplicate registration
      setState((prev) => ({ ...prev, isBackgroundActive: true }));
      return;
    }

    await Location.startLocationUpdatesAsync(BACKGROUND_LOCATION_TASK, {
      accuracy: Location.Accuracy.High,
      timeInterval: 10_000, // 10 seconds
      distanceInterval: 25, // or 25 meters — whichever triggers first
      deferredUpdatesInterval: 10_000,
      showsBackgroundLocationIndicator: true,
      foregroundService: {
        notificationTitle: 'KirayLink Active',
        notificationBody: 'Your location is being used for lead matching.',
        notificationColor: '#6366F1',
      },
    });

    setState((prev) => ({ ...prev, isBackgroundActive: true }));
  }, []);

  const stopBackgroundTracking = useCallback(async () => {
    const isRegistered = await TaskManager.isTaskRegisteredAsync(BACKGROUND_LOCATION_TASK);

    if (isRegistered) {
      await Location.stopLocationUpdatesAsync(BACKGROUND_LOCATION_TASK);
    }

    setState((prev) => ({ ...prev, isBackgroundActive: false }));
  }, []);

  // -----------------------------------------------------------------------
  // Effect: permission + foreground watcher + optional background task
  // -----------------------------------------------------------------------

  useEffect(() => {
    let foregroundSub: Location.LocationSubscription | null = null;
    let isMounted = true;

    const bootstrap = async () => {
      const permStatus = await requestPermissions();

      if (!isMounted) return;

      if (permStatus === 'denied') {
        setState((prev) => ({
          ...prev,
          permissionStatus: 'denied',
          error: 'Location access was denied. Please enable it in your device settings.',
        }));
        return;
      }

      setState((prev) => ({
        ...prev,
        permissionStatus: permStatus,
        error: null,
      }));

      // Start the foreground watcher for immediate coordinate updates
      foregroundSub = await Location.watchPositionAsync(
        {
          accuracy: Location.Accuracy.High,
          timeInterval: 5_000,
          distanceInterval: 10,
        },
        (loc) => {
          if (!isMounted) return;

          const coords: DeviceCoordinates = {
            latitude: loc.coords.latitude,
            longitude: loc.coords.longitude,
            accuracy: loc.coords.accuracy ?? 0,
            altitude: loc.coords.altitude,
            timestamp: loc.timestamp,
          };

          setState((prev) => ({ ...prev, coordinates: coords }));
        },
      );

      // Register the background subscriber so the TaskManager callback
      // can push coordinates into React state
      _subscriber = (coords) => {
        if (isMounted) {
          setState((prev) => ({ ...prev, coordinates: coords }));
        }
      };

      // Start background tracking if permissions allow
      if (permStatus === 'foreground_and_background' && enableBackground) {
        try {
          await startBackgroundTracking();
        } catch (err) {
          console.warn('[useRealtimeLocation] Background tracking failed to start:', err);
          // Non-fatal — foreground still works
        }
      }
    };

    bootstrap();

    // Cleanup on unmount
    return () => {
      isMounted = false;
      _subscriber = null;

      if (foregroundSub) {
        foregroundSub.remove();
      }

      // Don't stop background tracking on unmount — it should persist
      // across screen navigations. Call stopBackgroundTracking() explicitly
      // when the agent ends their shift.
    };
  }, [requestPermissions, enableBackground, startBackgroundTracking]);

  return state;
}
