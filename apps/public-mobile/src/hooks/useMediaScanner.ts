import { useState, useCallback } from 'react';
import * as ImagePicker from 'expo-image-picker';
import * as ImageManipulator from 'expo-image-manipulator';

export interface ScannedMedia {
  uri: string;
  width: number;
  height: number;
  mimeType: string;
  name: string;
}

export interface MediaScannerState {
  isRequestingPermissions: boolean;
  isProcessing: boolean;
  error: string | null;
}

export function useMediaScanner() {
  const [state, setState] = useState<MediaScannerState>({
    isRequestingPermissions: false,
    isProcessing: false,
    error: null,
  });

  // -----------------------------------------------------------------------
  // COMPRESSION PIPELINE
  // -----------------------------------------------------------------------

  const compressImage = async (uri: string): Promise<ScannedMedia | null> => {
    try {
      const result = await ImageManipulator.manipulateAsync(
        uri,
        [{ resize: { width: 2048 } }], // Expo maintains aspect ratio automatically if height omitted
        { compress: 0.85, format: ImageManipulator.SaveFormat.JPEG }
      );

      // Extract a generic filename from the new URI
      const filename = result.uri.split('/').pop() || `kiraylink_media_${Date.now()}.jpg`;

      return {
        uri: result.uri,
        width: result.width,
        height: result.height,
        mimeType: 'image/jpeg',
        name: filename,
      };
    } catch (err) {
      console.error('[useMediaScanner] Local compression failed:', err);
      return null;
    }
  };

  // -----------------------------------------------------------------------
  // PERMISSIONS
  // -----------------------------------------------------------------------

  const requestCameraPermission = async (): Promise<boolean> => {
    const { status } = await ImagePicker.requestCameraPermissionsAsync();
    return status === 'granted';
  };

  const requestLibraryPermission = async (): Promise<boolean> => {
    const { status } = await ImagePicker.requestMediaLibraryPermissionsAsync();
    return status === 'granted';
  };

  // -----------------------------------------------------------------------
  // EXECUTOR ACTIONS
  // -----------------------------------------------------------------------

  const scanDocument = useCallback(async (): Promise<ScannedMedia | null> => {
    setState((prev) => ({ ...prev, isRequestingPermissions: true, error: null }));
    const hasPermission = await requestCameraPermission();
    setState((prev) => ({ ...prev, isRequestingPermissions: false }));

    if (!hasPermission) {
      setState((prev) => ({ ...prev, error: 'Camera permission denied.' }));
      return null;
    }

    try {
      const result = await ImagePicker.launchCameraAsync({
        mediaTypes: 'images',
        allowsEditing: true, // Forces cropping UI for documents
        quality: 1, // Capture at max quality, compress later
      });

      if (result.canceled || !result.assets[0]) {
        return null;
      }

      setState((prev) => ({ ...prev, isProcessing: true }));
      const compressed = await compressImage(result.assets[0].uri);
      setState((prev) => ({ ...prev, isProcessing: false }));

      return compressed;
    } catch (err) {
      setState((prev) => ({
        ...prev,
        isProcessing: false,
        error: 'Hardware camera launch failed.',
      }));
      return null;
    }
  }, []);

  const capturePhotos = useCallback(async (): Promise<ScannedMedia[]> => {
    setState((prev) => ({ ...prev, isRequestingPermissions: true, error: null }));
    const hasPermission = await requestLibraryPermission();
    setState((prev) => ({ ...prev, isRequestingPermissions: false }));

    if (!hasPermission) {
      setState((prev) => ({ ...prev, error: 'Media library permission denied.' }));
      return [];
    }

    try {
      const result = await ImagePicker.launchImageLibraryAsync({
        mediaTypes: 'images',
        allowsMultipleSelection: true,
        quality: 1,
        selectionLimit: 10, // Sanity cap for property staging
      });

      if (result.canceled || !result.assets.length) {
        return [];
      }

      setState((prev) => ({ ...prev, isProcessing: true }));
      
      const compressedAssets: ScannedMedia[] = [];
      for (const asset of result.assets) {
        const compressed = await compressImage(asset.uri);
        if (compressed) {
          compressedAssets.push(compressed);
        }
      }
      
      setState((prev) => ({ ...prev, isProcessing: false }));
      return compressedAssets;
    } catch (err) {
      setState((prev) => ({
        ...prev,
        isProcessing: false,
        error: 'Media library launch failed.',
      }));
      return [];
    }
  }, []);

  return {
    state,
    scanDocument,
    capturePhotos,
  };
}
