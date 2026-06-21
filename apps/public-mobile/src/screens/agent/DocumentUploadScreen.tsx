import React, { useState } from 'react';
import {
  StyleSheet,
  View,
  Text,
  Pressable,
  Image,
  ActivityIndicator,
  ScrollView,
  Platform,
} from 'react-native';
import { createApiClient, ApiClientError } from '@kiraylink/core-sdk';
import { useMediaScanner, ScannedMedia } from '../../hooks/useMediaScanner';

const API_BASE_URL = process.env.EXPO_PUBLIC_API_URL || 'https://api.kiraylink.com';

type DocumentClassification = 'land_deed' | 'vehicle_logbook' | 'marketing_gallery';

interface DocumentUploadScreenProps {
  listingId: string;
  onUploadComplete: () => void;
}

export default function DocumentUploadScreen({
  listingId,
  onUploadComplete,
}: DocumentUploadScreenProps) {
  const { state: scannerState, scanDocument, capturePhotos } = useMediaScanner();
  
  const [mediaItems, setMediaItems] = useState<ScannedMedia[]>([]);
  const [classification, setClassification] = useState<DocumentClassification>('land_deed');
  const [isUploading, setIsUploading] = useState(false);
  const [uploadProgress, setUploadProgress] = useState(0);
  const [error, setError] = useState<{ message: string; trackingId?: string } | null>(null);

  // ------------------------------------------------------------------
  // MEDIA ACTIONS
  // ------------------------------------------------------------------

  const handleScanDocument = async () => {
    setError(null);
    const media = await scanDocument();
    if (media) {
      setMediaItems((prev) => [...prev, media]);
    }
  };

  const handleAddPhotos = async () => {
    setError(null);
    const mediaArray = await capturePhotos();
    if (mediaArray.length > 0) {
      setMediaItems((prev) => [...prev, ...mediaArray]);
    }
  };

  const handleRemoveItem = (index: number) => {
    setMediaItems((prev) => prev.filter((_, i) => i !== index));
  };

  // ------------------------------------------------------------------
  // NETWORK TRANSMISSION BRIDGE
  // ------------------------------------------------------------------

  const handleSubmit = async () => {
    if (mediaItems.length === 0) {
      setError({ message: 'Please capture or select at least one document.' });
      return;
    }

    setIsUploading(true);
    setError(null);
    setUploadProgress(0);

    try {
      const formData = new FormData();
      formData.append('listingId', listingId);
      formData.append('classification', classification);

      // Append binary chunk stream compatible with React Native FormData
      mediaItems.forEach((item, index) => {
        formData.append('files', {
          uri: Platform.OS === 'ios' ? item.uri.replace('file://', '') : item.uri,
          type: item.mimeType,
          name: item.name,
        } as any); // Required 'any' cast for React Native FormData typing quirks
      });

      // We explicitly bypass the core-sdk for multipart/form-data because 
      // standard fetch JSON headers conflict with boundary definitions.
      // But we will manually structure it to utilize the standard error interception.
      const token = 'mock-agent-token'; // In production, await getToken()

      const response = await fetch(`${API_BASE_URL}/api/media/upload`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          Accept: 'application/json',
          // DO NOT set Content-Type; let fetch generate the boundary
        },
        body: formData,
      });

      if (!response.ok) {
        let payload: any;
        let message = response.statusText;
        let trackingId: string | undefined;

        try {
          const text = await response.text();
          if (text) {
            payload = JSON.parse(text);
            message = payload.message || message;
            trackingId = payload.trackingId;
          }
        } catch {
          // Keep fallback
        }
        
        throw new ApiClientError(response.status, response.statusText, message, trackingId, payload);
      }

      setUploadProgress(100);
      onUploadComplete();
    } catch (err) {
      if (err instanceof ApiClientError) {
        setError({
          message: err.message || err.statusText,
          trackingId: err.trackingId,
        });
      } else {
        setError({ message: 'Network transmission failed or was interrupted.' });
      }
    } finally {
      setIsUploading(false);
    }
  };

  // ------------------------------------------------------------------
  // RENDER
  // ------------------------------------------------------------------

  return (
    <View style={styles.container}>
      {/* Header */}
      <View style={styles.header}>
        <Text style={styles.title}>Asset Ingestion</Text>
        <Text style={styles.subtitle}>Upload encrypted compliance documents.</Text>
      </View>

      {/* Error Overlay */}
      {(error || scannerState.error) && (
        <View style={styles.errorBanner}>
          <Text style={styles.errorText}>{error?.message || scannerState.error}</Text>
          {error?.trackingId && (
            <Text style={styles.errorTrackingId}>Tracking ID: {error.trackingId}</Text>
          )}
        </View>
      )}

      {/* Classification Dropdown Simulator */}
      <View style={styles.classificationContainer}>
        <Text style={styles.label}>Document Type</Text>
        <View style={styles.radioGroup}>
          {(['land_deed', 'vehicle_logbook', 'marketing_gallery'] as const).map((type) => (
            <Pressable
              key={type}
              style={[
                styles.radioItem,
                classification === type && styles.radioItemActive,
              ]}
              onPress={() => setClassification(type)}
              disabled={isUploading}
            >
              <Text
                style={[
                  styles.radioText,
                  classification === type && styles.radioTextActive,
                ]}
              >
                {type.replace('_', ' ').toUpperCase()}
              </Text>
            </Pressable>
          ))}
        </View>
      </View>

      {/* Media Picker Actions */}
      <View style={styles.actionRow}>
        <Pressable
          style={styles.actionButton}
          onPress={handleScanDocument}
          disabled={isUploading || scannerState.isProcessing}
        >
          <Text style={styles.actionText}>📷 Scan Document</Text>
        </Pressable>

        <Pressable
          style={styles.actionButton}
          onPress={handleAddPhotos}
          disabled={isUploading || scannerState.isProcessing}
        >
          <Text style={styles.actionText}>🖼️ Pick Gallery</Text>
        </Pressable>
      </View>

      {/* Processing Loader */}
      {scannerState.isProcessing && (
        <View style={styles.processingBar}>
          <ActivityIndicator size="small" color="#6366F1" />
          <Text style={styles.processingText}>Compressing assets...</Text>
        </View>
      )}

      {/* Preview Grid */}
      <ScrollView style={styles.previewContainer} contentContainerStyle={styles.previewGrid}>
        {mediaItems.map((item, idx) => (
          <View key={`${item.uri}-${idx}`} style={styles.previewCard}>
            <Image source={{ uri: item.uri }} style={styles.previewImage} />
            <Pressable
              style={styles.removeButton}
              onPress={() => handleRemoveItem(idx)}
              disabled={isUploading}
            >
              <Text style={styles.removeButtonText}>✕</Text>
            </Pressable>
            <View style={styles.metadataBadge}>
              <Text style={styles.metadataText}>
                {item.width}x{item.height}
              </Text>
            </View>
          </View>
        ))}
      </ScrollView>

      {/* Submission Bridge */}
      <View style={styles.footer}>
        <Pressable
          style={[
            styles.submitButton,
            (mediaItems.length === 0 || isUploading) && styles.submitButtonDisabled,
          ]}
          onPress={handleSubmit}
          disabled={mediaItems.length === 0 || isUploading}
        >
          {isUploading ? (
            <View style={styles.uploadingContainer}>
              <ActivityIndicator color="#FFFFFF" />
              <Text style={styles.submitText}>
                Transmitting Payload... {uploadProgress > 0 && `${uploadProgress}%`}
              </Text>
            </View>
          ) : (
            <Text style={styles.submitText}>Secure Upload ({mediaItems.length})</Text>
          )}
        </Pressable>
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
    padding: 16,
  },
  header: {
    marginBottom: 24,
    marginTop: 12,
  },
  title: {
    fontSize: 28,
    fontWeight: '800',
    color: '#FFFFFF',
    marginBottom: 4,
  },
  subtitle: {
    fontSize: 15,
    color: '#9CA3AF',
  },
  errorBanner: {
    backgroundColor: 'rgba(239, 68, 68, 0.1)',
    borderColor: 'rgba(239, 68, 68, 0.3)',
    borderWidth: 1,
    padding: 16,
    borderRadius: 12,
    marginBottom: 20,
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
  classificationContainer: {
    marginBottom: 24,
  },
  label: {
    fontSize: 14,
    color: '#D1D5DB',
    fontWeight: '600',
    marginBottom: 10,
  },
  radioGroup: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 10,
  },
  radioItem: {
    borderWidth: 1,
    borderColor: '#374151',
    backgroundColor: '#111111',
    paddingVertical: 10,
    paddingHorizontal: 14,
    borderRadius: 8,
  },
  radioItemActive: {
    borderColor: '#6366F1',
    backgroundColor: 'rgba(99, 102, 241, 0.1)',
  },
  radioText: {
    color: '#9CA3AF',
    fontSize: 12,
    fontWeight: '600',
  },
  radioTextActive: {
    color: '#818CF8',
  },
  actionRow: {
    flexDirection: 'row',
    gap: 12,
    marginBottom: 20,
  },
  actionButton: {
    flex: 1,
    backgroundColor: '#1F2937',
    paddingVertical: 14,
    borderRadius: 10,
    alignItems: 'center',
    borderWidth: 1,
    borderColor: '#374151',
  },
  actionText: {
    color: '#E5E7EB',
    fontSize: 14,
    fontWeight: '600',
  },
  processingBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    marginBottom: 16,
    padding: 12,
    backgroundColor: 'rgba(99, 102, 241, 0.05)',
    borderRadius: 8,
  },
  processingText: {
    color: '#818CF8',
    fontSize: 13,
    fontWeight: '500',
  },
  previewContainer: {
    flex: 1,
  },
  previewGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 12,
    paddingBottom: 20,
  },
  previewCard: {
    width: '47%',
    aspectRatio: 3 / 4,
    backgroundColor: '#111111',
    borderRadius: 12,
    overflow: 'hidden',
    borderWidth: 1,
    borderColor: '#1F2937',
    position: 'relative',
  },
  previewImage: {
    width: '100%',
    height: '100%',
    resizeMode: 'cover',
  },
  removeButton: {
    position: 'absolute',
    top: 8,
    right: 8,
    width: 28,
    height: 28,
    borderRadius: 14,
    backgroundColor: 'rgba(0,0,0,0.6)',
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.2)',
  },
  removeButtonText: {
    color: '#FFF',
    fontSize: 14,
    fontWeight: 'bold',
  },
  metadataBadge: {
    position: 'absolute',
    bottom: 8,
    left: 8,
    backgroundColor: 'rgba(0,0,0,0.6)',
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 6,
  },
  metadataText: {
    color: '#FFF',
    fontSize: 10,
    fontWeight: '500',
  },
  footer: {
    paddingTop: 16,
    borderTopWidth: 1,
    borderColor: '#1F2937',
  },
  submitButton: {
    backgroundColor: '#6366F1',
    paddingVertical: 16,
    borderRadius: 12,
    alignItems: 'center',
  },
  submitButtonDisabled: {
    backgroundColor: '#374151',
  },
  submitText: {
    color: '#FFFFFF',
    fontSize: 16,
    fontWeight: '700',
  },
  uploadingContainer: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
});
