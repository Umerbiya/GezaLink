/**
 * Pure video-file validation — no React Native imports, so it's runnable under
 * plain Node for tests (see src/lib/__tests__/video-validation.test.ts). Callers
 * read the bytes/size from the picked asset. Kept byte-for-byte in step with
 * partner-app's copy so broker and owner uploads validate identically.
 */

export const MAX_VIDEO_BYTES = 50 * 1024 * 1024;

export type VideoContainer = 'mp4' | 'webm';

export type VideoValidationError = 'file_too_large' | 'unsupported_format';

export type VideoValidationResult =
  | { ok: true; container: VideoContainer }
  | { ok: false; error: VideoValidationError };

/**
 * Sniffs the container format from the first bytes of the file — an MP4's `ftyp`
 * box atom starts at offset 4, a WebM/Matroska file starts with the EBML magic
 * number. Ignores the file extension and any client-supplied MIME type, both of
 * which are trivially spoofable.
 */
export function sniffVideoContainer(bytes: Uint8Array): VideoContainer | null {
  if (bytes.length < 12) return null;

  // WebM/Matroska: EBML header 0x1A45DFA3 at offset 0.
  if (bytes[0] === 0x1a && bytes[1] === 0x45 && bytes[2] === 0xdf && bytes[3] === 0xa3) {
    return 'webm';
  }

  // MP4/ISO-BMFF: ASCII "ftyp" at offset 4.
  if (bytes[4] === 0x66 && bytes[5] === 0x74 && bytes[6] === 0x79 && bytes[7] === 0x70) {
    return 'mp4';
  }

  return null;
}

export function validateVideoFile(bytes: Uint8Array, sizeBytes: number): VideoValidationResult {
  if (sizeBytes <= 0 || sizeBytes > MAX_VIDEO_BYTES) {
    return { ok: false, error: 'file_too_large' };
  }
  const container = sniffVideoContainer(bytes);
  if (!container) {
    return { ok: false, error: 'unsupported_format' };
  }
  return { ok: true, container };
}

export function containerToContentType(container: VideoContainer): 'video/mp4' | 'video/webm' {
  return container === 'webm' ? 'video/webm' : 'video/mp4';
}
