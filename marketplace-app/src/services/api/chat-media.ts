import * as ImageManipulator from 'expo-image-manipulator';
import * as ImagePicker from 'expo-image-picker';

import type { RecoveredAsset } from '@/lib/pending-capture';
import { launchCameraFor } from '@/services/camera';

/**
 * Photos for a chat message (S5.6): from the library (several at once) or the camera. Each is resized to at most 1600 px on its long
 * side and converted to WebP, so a phone photo is well under the 10 MB a message photo may be. Only the local file is kept (never base64):
 * the outgoing queue stores the URI and uploads when the connection is there.
 */

export interface ChatPhoto {
  uri: string;
  mimeType: 'image/webp';
}

const MAX_SIDE = 1600;

async function prepare(assets: ImagePicker.ImagePickerAsset[]): Promise<ChatPhoto[]> {
  const out: ChatPhoto[] = [];
  for (const a of assets) {
    if (!a.uri) continue;
    try {
      const resize = a.width && a.height ? (a.width >= a.height ? { width: Math.min(a.width, MAX_SIDE) } : { height: Math.min(a.height, MAX_SIDE) }) : null;
      const r = await ImageManipulator.manipulateAsync(a.uri, resize ? [{ resize }] : [], { compress: 0.8, format: ImageManipulator.SaveFormat.WEBP });
      out.push({ uri: r.uri, mimeType: 'image/webp' });
    } catch {
      // A photo that cannot be converted is skipped rather than sent in a format the thread refuses.
    }
  }
  return out;
}

/** Up to `remaining` photos from the library; `[]` when cancelled, and `null` when the permission was refused. */
export async function pickChatPhotos(remaining: number): Promise<ChatPhoto[] | null> {
  const perm = await ImagePicker.requestMediaLibraryPermissionsAsync();
  if (!perm.granted) return null;
  const result = await ImagePicker.launchImageLibraryAsync({
    mediaTypes: ['images'],
    allowsMultipleSelection: true,
    selectionLimit: Math.max(1, remaining),
    quality: 0.8,
  });
  return result.canceled ? [] : prepare(result.assets);
}

/** One photo from the camera; `[]` when cancelled, and `null` when the permission was refused. */
export async function takeChatPhoto(conversationId: string): Promise<ChatPhoto[] | null> {
  const perm = await ImagePicker.requestCameraPermissionsAsync();
  if (!perm.granted) return null;
  const result = await launchCameraFor({ kind: 'chat', id: conversationId }, { quality: 0.8 });
  return result.canceled ? [] : prepare(result.assets);
}

export const recoveredChatPhotos = (assets: RecoveredAsset[]): Promise<ChatPhoto[]> => prepare(assets as ImagePicker.ImagePickerAsset[]);
