import React, { useState, useEffect, useCallback } from 'react';
import {
  StyleSheet,
  View,
  Text,
  ActivityIndicator,
  Pressable,
  Linking,
  Platform,
} from 'react-native';
import MapView, { Marker, Circle, PROVIDER_GOOGLE, Region } from 'react-native-maps';
import { createApiClient, ApiClientError } from '@kiraylink/core-sdk';
import { useRealtimeLocation } from '../../hooks/useRealtimeLocation';
import type { LeadMarkerData } from '../../types/geolocation';

// ============================================================================
// CONSTANTS
// ============================================================================

/** Default geofence radius in meters for agent assignment territories. */
const TERRITORY_RADIUS_METERS = 3_000;

/** Addis Ababa center fallback when GPS hasn't locked yet. */
const ADDIS_ABABA_FALLBACK: Region = {
  latitude: 9.0192,
  longitude: 38.7525,
  latitudeDelta: 0.05,
  longitudeDelta: 0.05,
};

/** API base URL — should be injected via config in production. */
const API_BASE_URL = process.env.EXPO_PUBLIC_API_URL || 'https://api.kiraylink.com';

// ============================================================================
// LEAD MAP SCREEN
// ============================================================================

export default function LeadMapScreen() {
  const location = useRealtimeLocation(true);
  const [leads, setLeads] = useState<LeadMarkerData[]>([]);
  const [isLoadingLeads, setIsLoadingLeads] = useState(false);
  const [leadsError, setLeadsError] = useState<string | null>(null);

  // Build the map region from live coordinates or fallback
  const mapRegion: Region = location.coordinates
    ? {
        latitude: location.coordinates.latitude,
        longitude: location.coordinates.longitude,
        latitudeDelta: 0.03,
        longitudeDelta: 0.03,
      }
    : ADDIS_ABABA_FALLBACK;

  // ------------------------------------------------------------------
  // Fetch nearby leads from the portal API
  // ------------------------------------------------------------------

  const fetchNearbyLeads = useCallback(async () => {
    if (!location.coordinates) return;

    setIsLoadingLeads(true);
    setLeadsError(null);

    try {
      const apiClient = createApiClient(API_BASE_URL, async () => {
        // In production, retrieve the stored agent access token here
        return null;
      });

      const result = await apiClient.get<{ data: LeadMarkerData[] }>('/api/portal/leads/nearby', {
        params: {
          lat: location.coordinates.latitude,
          lng: location.coordinates.longitude,
          radiusMeters: TERRITORY_RADIUS_METERS,
        },
      });

      setLeads(result.data ?? []);
    } catch (err) {
      if (err instanceof ApiClientError) {
        setLeadsError(err.message);
      } else {
        setLeadsError('Failed to load nearby leads.');
      }
    } finally {
      setIsLoadingLeads(false);
    }
  }, [location.coordinates]);

  useEffect(() => {
    fetchNearbyLeads();
  }, [fetchNearbyLeads]);

  // ------------------------------------------------------------------
  // PERMISSION DENIED — Action Card Fallback
  // ------------------------------------------------------------------

  if (location.permissionStatus === 'denied') {
    return (
      <View style={styles.fallbackContainer}>
        <View style={styles.fallbackCard}>
          <Text style={styles.fallbackIcon}>📍</Text>
          <Text style={styles.fallbackTitle}>Location Access Required</Text>
          <Text style={styles.fallbackBody}>
            KirayLink needs access to your device location to display nearby leads and
            match you with prospects in your assigned territory.
          </Text>
          <Pressable
            style={styles.settingsButton}
            onPress={() => {
              if (Platform.OS === 'ios') {
                Linking.openURL('app-settings:');
              } else {
                Linking.openSettings();
              }
            }}
          >
            <Text style={styles.settingsButtonText}>Open Device Settings</Text>
          </Pressable>
        </View>
      </View>
    );
  }

  // ------------------------------------------------------------------
  // LOADING STATE — Waiting for first GPS fix
  // ------------------------------------------------------------------

  if (location.permissionStatus === 'undetermined' || !location.coordinates) {
    return (
      <View style={styles.fallbackContainer}>
        <ActivityIndicator size="large" color="#6366F1" />
        <Text style={styles.loadingText}>Acquiring GPS signal...</Text>
        {location.isBackgroundActive && (
          <Text style={styles.statusBadge}>● Background tracking active</Text>
        )}
      </View>
    );
  }

  // ------------------------------------------------------------------
  // MAP RENDER
  // ------------------------------------------------------------------

  return (
    <View style={styles.container}>
      <MapView
        style={styles.map}
        provider={Platform.OS === 'android' ? PROVIDER_GOOGLE : undefined}
        region={mapRegion}
        showsUserLocation
        showsMyLocationButton
        showsCompass
      >
        {/* Territory Geofence Radial Overlay */}
        <Circle
          center={{
            latitude: location.coordinates.latitude,
            longitude: location.coordinates.longitude,
          }}
          radius={TERRITORY_RADIUS_METERS}
          strokeColor="rgba(99, 102, 241, 0.6)"
          fillColor="rgba(99, 102, 241, 0.08)"
          strokeWidth={2}
        />

        {/* Lead Markers */}
        {leads.map((lead) => (
          <Marker
            key={lead.id}
            coordinate={{
              latitude: lead.latitude,
              longitude: lead.longitude,
            }}
            title={lead.label}
            description={lead.category === 'real_estate' ? 'Property Lead' : 'Vehicle Lead'}
            pinColor={lead.category === 'real_estate' ? '#6366F1' : '#10B981'}
          />
        ))}
      </MapView>

      {/* Floating Status Bar */}
      <View style={styles.statusOverlay}>
        <View style={styles.statusRow}>
          <View style={styles.statusDot} />
          <Text style={styles.statusLabel}>
            {location.isBackgroundActive ? 'Background Active' : 'Foreground Only'}
          </Text>
        </View>

        <Text style={styles.accuracyLabel}>
          ±{Math.round(location.coordinates.accuracy)}m accuracy
        </Text>

        {isLoadingLeads && (
          <ActivityIndicator size="small" color="#6366F1" style={styles.leadsSpinner} />
        )}

        {leadsError && (
          <Text style={styles.errorLabel}>{leadsError}</Text>
        )}

        <Text style={styles.leadsCount}>
          {leads.length} lead{leads.length !== 1 ? 's' : ''} in range
        </Text>
      </View>
    </View>
  );
}

// ============================================================================
// STYLES
// ============================================================================

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: '#0A0A0A',
  },
  map: {
    flex: 1,
  },

  // Status overlay floating on top of the map
  statusOverlay: {
    position: 'absolute',
    bottom: 40,
    left: 16,
    right: 16,
    backgroundColor: 'rgba(10, 10, 10, 0.88)',
    borderRadius: 16,
    paddingVertical: 14,
    paddingHorizontal: 18,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    flexWrap: 'wrap',
    gap: 8,
    borderWidth: 1,
    borderColor: 'rgba(99, 102, 241, 0.3)',
  },
  statusRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  statusDot: {
    width: 8,
    height: 8,
    borderRadius: 4,
    backgroundColor: '#10B981',
  },
  statusLabel: {
    fontSize: 12,
    fontWeight: '600',
    color: '#D1D5DB',
  },
  accuracyLabel: {
    fontSize: 12,
    color: '#9CA3AF',
  },
  leadsSpinner: {
    marginLeft: 8,
  },
  errorLabel: {
    fontSize: 12,
    color: '#F87171',
  },
  leadsCount: {
    fontSize: 13,
    fontWeight: '700',
    color: '#FFFFFF',
  },

  // Fallback / Permission Denied
  fallbackContainer: {
    flex: 1,
    backgroundColor: '#0A0A0A',
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 32,
  },
  fallbackCard: {
    backgroundColor: '#111111',
    borderRadius: 20,
    padding: 32,
    alignItems: 'center',
    borderWidth: 1,
    borderColor: '#1F1F1F',
    width: '100%',
    maxWidth: 380,
  },
  fallbackIcon: {
    fontSize: 48,
    marginBottom: 16,
  },
  fallbackTitle: {
    fontSize: 20,
    fontWeight: '700',
    color: '#FFFFFF',
    textAlign: 'center',
    marginBottom: 12,
  },
  fallbackBody: {
    fontSize: 14,
    lineHeight: 22,
    color: '#9CA3AF',
    textAlign: 'center',
    marginBottom: 24,
  },
  settingsButton: {
    backgroundColor: '#6366F1',
    paddingVertical: 14,
    paddingHorizontal: 28,
    borderRadius: 12,
    width: '100%',
    alignItems: 'center',
  },
  settingsButtonText: {
    fontSize: 15,
    fontWeight: '700',
    color: '#FFFFFF',
  },
  loadingText: {
    fontSize: 16,
    color: '#D1D5DB',
    marginTop: 16,
  },
  statusBadge: {
    fontSize: 12,
    color: '#10B981',
    marginTop: 8,
    fontWeight: '600',
  },
});
