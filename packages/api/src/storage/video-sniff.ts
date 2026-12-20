/**
 * Which video container a file really is, from its first bytes (video audit, dec-20). Pure, like `upload-size.ts`.
 *
 * The app sniffs the file it picked before it asks for a slot (`packages/api-client/src/shared/video-validation.ts`, a copy: the Expo
 * apps are not workspace members), but a presigned PUT signs only the key and the Content-Type header, never the bytes, so the
 * server cannot take the client's word. `/v1/media/video/confirm` reads the first bytes of the stored object and asks this. The
 * two copies are held equal by `packages/core-sdk/src/__fixtures__/video-sniff.json`, which both suites run.
 *
 * The extension and any MIME type are ignored: both are spoofable.
 */

export type VideoContainer = 'mp4' | 'webm';

/** How many bytes `sniffVideoContainer` needs. */
export const VIDEO_SNIFF_BYTES = 12;

export function sniffVideoContainer(bytes: Uint8Array): VideoContainer | null {
  if (bytes.length < VIDEO_SNIFF_BYTES) return null;
  // WebM/Matroska: EBML header 0x1A45DFA3 at offset 0.
  if (bytes[0] === 0x1a && bytes[1] === 0x45 && bytes[2] === 0xdf && bytes[3] === 0xa3) return 'webm';
  // MP4/ISO-BMFF: ASCII "ftyp" at offset 4.
  if (bytes[4] === 0x66 && bytes[5] === 0x74 && bytes[6] === 0x79 && bytes[7] === 0x70) return 'mp4';
  return null;
}

/** The container a stored video key claims by its extension (what the presign signed the Content-Type for). */
export function containerOfVideoKey(key: string): VideoContainer {
  return key.toLowerCase().endsWith('.webm') ? 'webm' : 'mp4';
}
