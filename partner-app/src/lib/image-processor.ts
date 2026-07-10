import { manipulateAsync, SaveFormat } from 'expo-image-manipulator';
import type { ImagePickerAsset } from 'expo-image-picker';

const MAX_DIMENSION = 1920;
const COMPRESS_QUALITY = 0.82;

export type ProcessedImage = {
  uri: string;
  base64: string;
  width: number;
  height: number;
  mimeType: 'image/webp';
};

/**
 * Compress, resize (max 1920px on the longest side), and convert to WebP.
 * Returns a local file URI + base64 string ready for upload.
 */
export async function processImage(asset: ImagePickerAsset): Promise<ProcessedImage> {
  const { width, height } = asset;

  // Only resize if the image exceeds our target dimension.
  const actions: Parameters<typeof manipulateAsync>[1] = [];
  if (width > MAX_DIMENSION || height > MAX_DIMENSION) {
    if (width >= height) {
      actions.push({ resize: { width: MAX_DIMENSION } });
    } else {
      actions.push({ resize: { height: MAX_DIMENSION } });
    }
  }

  const result = await manipulateAsync(asset.uri, actions, {
    compress: COMPRESS_QUALITY,
    format: SaveFormat.WEBP,
    base64: true,
  });

  return {
    uri: result.uri,
    base64: result.base64 ?? '',
    width: result.width,
    height: result.height,
    mimeType: 'image/webp',
  };
}
