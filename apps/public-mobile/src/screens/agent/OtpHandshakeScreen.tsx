import React, { useState } from 'react';
import {
  StyleSheet,
  View,
  Text,
  TextInput,
  Pressable,
  ActivityIndicator,
  KeyboardAvoidingView,
  Platform,
  TouchableWithoutFeedback,
  Keyboard,
} from 'react-native';
import { createApiClient, ApiClientError } from '@kiraylink/core-sdk';
import { useRealtimeLocation } from '../../hooks/useRealtimeLocation';

/** API base URL — should be injected via config in production. */
const API_BASE_URL = process.env.EXPO_PUBLIC_API_URL || 'https://api.kiraylink.com';

export interface OtpHandshakeScreenProps {
  leadId: string;
  prospectName: string;
  onVerificationSuccess: () => void;
  onCancel: () => void;
}

export default function OtpHandshakeScreen({
  leadId,
  prospectName,
  onVerificationSuccess,
  onCancel,
}: OtpHandshakeScreenProps) {
  const [otp, setOtp] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [error, setError] = useState<{ message: string; trackingId?: string } | null>(null);

  // Extract the live coordinates for spatial comparison
  const location = useRealtimeLocation(false); // Background tracking not strictly needed just for the handshake

  const handleSubmit = async () => {
    // 1. Local Validation
    if (otp.length < 4 || otp.length > 6) {
      setError({ message: 'Please enter a valid 4-to-6 digit verification code.' });
      return;
    }

    if (!location.coordinates) {
      setError({ message: 'Waiting for a secure GPS signal. Please ensure location services are enabled.' });
      return;
    }

    setError(null);
    setIsSubmitting(true);

    try {
      // 2. Network Payload Configuration
      const apiClient = createApiClient(API_BASE_URL, async () => {
        // Mock token injection
        return 'mock-agent-token';
      });

      // 3. Hardware Mutation Flow & Anti-bypass Execution
      await apiClient.post(`/api/leads/${leadId}/handshake`, {
        otpToken: otp,
        agentCoordinates: {
          latitude: location.coordinates.latitude,
          longitude: location.coordinates.longitude,
          accuracy: location.coordinates.accuracy,
        },
      });

      // 4. Success Transition
      onVerificationSuccess();
    } catch (err) {
      // 5. Error Interception (e.g., OutofBoundsError or InvalidOtpError)
      if (err instanceof ApiClientError) {
        setError({
          message: err.message || err.statusText,
          trackingId: err.trackingId,
        });
      } else {
        setError({ message: 'An unexpected hardware or network error occurred.' });
      }
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <KeyboardAvoidingView
      style={styles.container}
      behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
    >
      <TouchableWithoutFeedback onPress={Keyboard.dismiss}>
        <View style={styles.inner}>
          {/* Header & Context */}
          <View style={styles.headerContainer}>
            <Text style={styles.headerTitle}>Secure Handshake</Text>
            <Text style={styles.leadName}>Lead: {prospectName}</Text>
            <View style={styles.warningBox}>
              <Text style={styles.warningText}>
                ⚠️ Premium details will unlock once spatial bounds and customer OTP are confirmed.
              </Text>
            </View>
          </View>

          {/* Error Banner */}
          {error && (
            <View style={styles.errorBanner}>
              <Text style={styles.errorText}>{error.message}</Text>
              {error.trackingId && (
                <Text style={styles.errorTrackingId}>Tracking ID: {error.trackingId}</Text>
              )}
            </View>
          )}

          {/* Form */}
          <View style={styles.formContainer}>
            <Text style={styles.inputLabel}>Enter Customer PIN</Text>
            <TextInput
              style={styles.otpInput}
              value={otp}
              onChangeText={(text) => {
                setOtp(text.replace(/[^0-9]/g, ''));
                if (error) setError(null);
              }}
              keyboardType="number-pad"
              maxLength={6}
              autoFocus
              editable={!isSubmitting}
              placeholder="000000"
              placeholderTextColor="#4B5563"
            />

            {/* GPS Lock Status Indicator */}
            <View style={styles.gpsStatusContainer}>
              <View
                style={[
                  styles.gpsIndicator,
                  location.coordinates ? styles.gpsIndicatorLocked : styles.gpsIndicatorPending,
                ]}
              />
              <Text style={styles.gpsStatusText}>
                {location.coordinates
                  ? `GPS Locked (±${Math.round(location.coordinates.accuracy)}m)`
                  : 'Acquiring secure GPS signal...'}
              </Text>
            </View>

            {/* Actions */}
            <Pressable
              style={[
                styles.submitButton,
                (isSubmitting || !location.coordinates || otp.length < 4) && styles.submitButtonDisabled,
              ]}
              onPress={handleSubmit}
              disabled={isSubmitting || !location.coordinates || otp.length < 4}
            >
              {isSubmitting ? (
                <ActivityIndicator color="#FFFFFF" />
              ) : (
                <Text style={styles.submitButtonText}>Verify & Unlock</Text>
              )}
            </Pressable>

            <Pressable
              style={styles.cancelButton}
              onPress={onCancel}
              disabled={isSubmitting}
            >
              <Text style={styles.cancelButtonText}>Cancel</Text>
            </Pressable>
          </View>
        </View>
      </TouchableWithoutFeedback>
    </KeyboardAvoidingView>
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
  inner: {
    flex: 1,
    paddingHorizontal: 24,
    justifyContent: 'center',
  },
  headerContainer: {
    marginBottom: 32,
    alignItems: 'center',
  },
  headerTitle: {
    fontSize: 28,
    fontWeight: '800',
    color: '#FFFFFF',
    marginBottom: 8,
  },
  leadName: {
    fontSize: 16,
    color: '#9CA3AF',
    marginBottom: 20,
    fontWeight: '600',
  },
  warningBox: {
    backgroundColor: 'rgba(245, 158, 11, 0.1)',
    borderColor: 'rgba(245, 158, 11, 0.3)',
    borderWidth: 1,
    paddingVertical: 12,
    paddingHorizontal: 16,
    borderRadius: 8,
    width: '100%',
  },
  warningText: {
    color: '#FCD34D',
    fontSize: 13,
    lineHeight: 18,
    textAlign: 'center',
  },
  errorBanner: {
    backgroundColor: 'rgba(239, 68, 68, 0.1)',
    borderColor: 'rgba(239, 68, 68, 0.3)',
    borderWidth: 1,
    padding: 16,
    borderRadius: 12,
    marginBottom: 24,
  },
  errorText: {
    color: '#FCA5A5',
    fontSize: 14,
    fontWeight: '500',
    marginBottom: 4,
  },
  errorTrackingId: {
    color: '#9CA3AF',
    fontSize: 11,
  },
  formContainer: {
    width: '100%',
  },
  inputLabel: {
    fontSize: 14,
    color: '#D1D5DB',
    marginBottom: 10,
    fontWeight: '600',
  },
  otpInput: {
    backgroundColor: '#111111',
    borderWidth: 1,
    borderColor: '#374151',
    borderRadius: 12,
    color: '#FFFFFF',
    fontSize: 32,
    fontWeight: '700',
    textAlign: 'center',
    paddingVertical: 16,
    marginBottom: 20,
    letterSpacing: 8,
  },
  gpsStatusContainer: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 32,
    gap: 8,
  },
  gpsIndicator: {
    width: 8,
    height: 8,
    borderRadius: 4,
  },
  gpsIndicatorPending: {
    backgroundColor: '#F59E0B', // Amber
  },
  gpsIndicatorLocked: {
    backgroundColor: '#10B981', // Emerald
  },
  gpsStatusText: {
    fontSize: 13,
    color: '#9CA3AF',
  },
  submitButton: {
    backgroundColor: '#6366F1',
    paddingVertical: 16,
    borderRadius: 12,
    alignItems: 'center',
    marginBottom: 16,
  },
  submitButtonDisabled: {
    backgroundColor: '#374151',
  },
  submitButtonText: {
    color: '#FFFFFF',
    fontSize: 16,
    fontWeight: '700',
  },
  cancelButton: {
    paddingVertical: 16,
    borderRadius: 12,
    alignItems: 'center',
  },
  cancelButtonText: {
    color: '#9CA3AF',
    fontSize: 16,
    fontWeight: '600',
  },
});
