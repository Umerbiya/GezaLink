import AsyncStorage from '@react-native-async-storage/async-storage';
import * as ImagePicker from 'expo-image-picker';
import { Platform } from 'react-native';

import { holdRecovered, parseTarget, serializeTarget, type CaptureTarget } from '@/lib/pending-capture';

const KEY = 'gezalink.pending-capture';

/** The camera, with the asking screen noted first so a killed app can return to it. */
export async function launchCameraFor(target: CaptureTarget, options: ImagePicker.ImagePickerOptions): Promise<ImagePicker.ImagePickerResult> {
  if (Platform.OS === 'android') await AsyncStorage.setItem(KEY, serializeTarget(target, Date.now())).catch(() => undefined);
  try {
    return await ImagePicker.launchCameraAsync(options);
  } finally {
    await AsyncStorage.removeItem(KEY).catch(() => undefined);
  }
}

/**
 * Called once when the signed-in app starts. A note still there means the app died with the camera open: returns the screen to go back to,
 * having kept the photo for it (none when the person had closed the camera without one).
 */
export async function recoverCapture(): Promise<CaptureTarget | null> {
  if (Platform.OS !== 'android') return null;
  const raw = await AsyncStorage.getItem(KEY).catch(() => null);
  if (!raw) return null;
  await AsyncStorage.removeItem(KEY).catch(() => undefined);
  const target = parseTarget(raw, Date.now());
  if (!target) return null;
  // the result can arrive a moment after the app is up
  for (let attempt = 0; attempt < 10; attempt++) {
    const result = await ImagePicker.getPendingResultAsync().catch(() => null);
    if (result && 'assets' in result) {
      if (result.assets?.length) holdRecovered(target, result.assets);
      break;
    }
    if (result) break;
    await new Promise((resolve) => setTimeout(resolve, 300));
  }
  return target;
}
