import AsyncStorage from '@react-native-async-storage/async-storage';
import { Directory, File, Paths } from 'expo-file-system';
import * as ImagePicker from 'expo-image-picker';
import { Image, Platform } from 'react-native';

import { holdRecovered, newestShot, parseTarget, serializeTarget, type CaptureTarget, type RecoveredAsset } from '@/lib/pending-capture';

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
  const result = await ImagePicker.getPendingResultAsync().catch(() => null);
  const assets = result && 'assets' in result && result.assets?.length ? result.assets : await shotFromCache(target.at);
  if (assets.length) holdRecovered(target, assets);
  return target;
}

/** The file `launchCameraAsync` had the camera write (`expo-image-picker` keeps them in `cache/ImagePicker`). */
async function shotFromCache(since: number): Promise<RecoveredAsset[]> {
  try {
    const files = new Directory(Paths.cache, 'ImagePicker')
      .list()
      .filter((f): f is File => f instanceof File)
      .map((f) => ({ uri: f.uri, size: f.size ?? 0, modifiedAt: f.info().modificationTime ?? 0 }));
    const uri = newestShot(files, since);
    if (!uri) return [];
    const { width, height } = await Image.getSize(uri);
    return [{ uri, width, height }];
  } catch {
    return [];
  }
}
