import { NextResponse } from 'next/server';
import { PhotonImage, rotate, draw_text_with_border } from '@cf-wasm/photon';
import { uploadProcessedMedia } from '@Gezalink/api';

const MAX_BYTES = 5 * 1024 * 1024; // 5MB

/**
 * Receives a single raw image via multipart/form-data and runs the full
 * processing pipeline before it is saved:
 *   1. Strict server-side file-type validation (real image format via magic
 *      bytes, not the client-supplied mime hint).
 *   2. Watermark every image with a "GezaLink" text mark (visible but unobtrusive).
 *   3. Convert to WebP.
 * Only the processed WebP is ever persisted — the original is never stored.
 *
 * Uses @cf-wasm/photon (WASM) rather than sharp — this route runs on
 * Cloudflare Workers, which cannot load sharp's native binary.
 */
export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id: listingId } = await params;

  try {
    const form = await req.formData();
    const file = form.get('file');

    if (!(file instanceof File)) {
      return NextResponse.json({ error: 'No file provided' }, { status: 400 });
    }
    if (file.size === 0) {
      return NextResponse.json({ error: 'File is empty' }, { status: 400 });
    }
    if (file.size > MAX_BYTES) {
      return NextResponse.json({ error: 'File exceeds the 5MB limit' }, { status: 400 });
    }

    const inputBytes = new Uint8Array(await file.arrayBuffer());

    // 1. Validate the *actual* image format by its magic bytes — the client mime
    //    type is ignored. A renamed .exe or a corrupt file is rejected here.
    const format = detectImageFormat(inputBytes);
    if (!format) {
      return NextResponse.json({ error: 'Only JPEG, PNG, or WebP images are allowed' }, { status: 400 });
    }

    let decoded: PhotonImage;
    try {
      decoded = PhotonImage.new_from_byteslice(inputBytes);
    } catch {
      return NextResponse.json({ error: 'File is not a readable image' }, { status: 400 });
    }

    // Normalise EXIF orientation first, then read the *displayed* dimensions so the
    // watermark overlay lines up regardless of the camera rotation flag.
    const degrees = format === 'jpeg' ? orientationToDegrees(readJpegOrientation(inputBytes)) : 0;
    const oriented = degrees === 0 ? decoded : rotate(decoded, degrees);
    const width = oriented.get_width();
    const height = oriented.get_height();

    // 2. Stamp a "GezaLink" watermark sized relative to the image (~4.5% of width),
    //    anchored bottom-right, with a dark border so it stays legible on any photo.
    const text = 'GezaLink';
    const fontSize = Math.max(18, Math.round(width * 0.045));
    const pad = Math.round(fontSize * 0.7);
    const x = Math.max(0, Math.round(width - pad - text.length * fontSize * 0.6));
    const y = Math.max(0, Math.round(height - pad - fontSize));
    draw_text_with_border(oriented, text, x, y, fontSize);

    // 3. Convert to WebP to keep files small for fast frontend loads.
    const processed = oriented.get_bytes_webp();

    // Hand off to the api package for authorization + storage upload + DB write.
    const result = await uploadProcessedMedia(listingId, processed);
    if (result.error || !result.data) {
      return NextResponse.json({ error: result.error?.message ?? 'Failed to save image' }, { status: 400 });
    }

    return NextResponse.json({ data: result.data });
  } catch (e: any) {
    console.error('[media upload]', e);
    return NextResponse.json({ error: 'An unexpected error occurred' }, { status: 500 });
  }
}

function detectImageFormat(bytes: Uint8Array): 'jpeg' | 'png' | 'webp' | null {
  if (bytes.length < 12) return null;
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return 'jpeg';
  if (bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) return 'png';
  if (
    bytes[0] === 0x52 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x46 &&
    bytes[8] === 0x57 && bytes[9] === 0x45 && bytes[10] === 0x42 && bytes[11] === 0x50
  ) {
    return 'webp';
  }
  return null;
}

/** Reads the EXIF orientation tag (1-8) from a JPEG buffer; defaults to 1 (no rotation). */
function readJpegOrientation(bytes: Uint8Array): number {
  try {
    if (bytes[0] !== 0xff || bytes[1] !== 0xd8) return 1;
    let offset = 2;
    while (offset + 4 <= bytes.length) {
      if (bytes[offset] !== 0xff) break;
      const marker = bytes[offset + 1];
      if (marker === 0xda) break; // Start of Scan — no more metadata after this

      const segLength = (bytes[offset + 2] << 8) | bytes[offset + 3];
      if (marker === 0xe1) {
        const segStart = offset + 4;
        const isExif =
          bytes[segStart] === 0x45 && bytes[segStart + 1] === 0x78 &&
          bytes[segStart + 2] === 0x69 && bytes[segStart + 3] === 0x66;
        if (isExif) {
          const tiffStart = segStart + 6; // skip "Exif\0\0"
          const little = bytes[tiffStart] === 0x49; // 'II'
          const u16 = (o: number) =>
            little ? bytes[o] | (bytes[o + 1] << 8) : (bytes[o] << 8) | bytes[o + 1];
          const u32 = (o: number) =>
            little
              ? (bytes[o] | (bytes[o + 1] << 8) | (bytes[o + 2] << 16) | (bytes[o + 3] << 24)) >>> 0
              : ((bytes[o] << 24) | (bytes[o + 1] << 16) | (bytes[o + 2] << 8) | bytes[o + 3]) >>> 0;
          const ifdStart = tiffStart + u32(tiffStart + 4);
          const entryCount = u16(ifdStart);
          for (let i = 0; i < entryCount; i++) {
            const entryOffset = ifdStart + 2 + i * 12;
            if (u16(entryOffset) === 0x0112) {
              return u16(entryOffset + 8);
            }
          }
        }
      }
      offset += 2 + segLength;
    }
  } catch {
    // fall through to default
  }
  return 1;
}

function orientationToDegrees(orientation: number): number {
  switch (orientation) {
    case 3: return 180;
    case 6: return 90;
    case 8: return 270;
    default: return 0;
  }
}
