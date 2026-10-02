import { NextResponse } from 'next/server';
import sharp from 'sharp';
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
 * Uses `sharp` (native binary) rather than `@cf-wasm/photon` (WASM) — this route
 * ran on Cloudflare Workers, which cannot load sharp's native binary; Phase 7 of
 * docs/api/migration-to-rest-api.md moves the portal to a Node standalone
 * container, where sharp is the faster, simpler choice.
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

    // Normalise EXIF orientation first (sharp reads the embedded orientation tag
    // and bakes it into the pixels, then strips the tag), then read the
    // *displayed* dimensions so the watermark overlay lines up regardless of the
    // camera rotation flag.
    const oriented = await orientImage(inputBytes);
    if (!oriented) {
      return NextResponse.json({ error: 'File is not a readable image' }, { status: 400 });
    }
    const { width, height } = oriented.info;

    // 2. Stamp a "GezaLink" watermark sized relative to the image (~4.5% of width),
    //    anchored bottom-right, with a dark border so it stays legible on any photo.
    const text = 'GezaLink';
    const fontSize = Math.max(18, Math.round(width * 0.045));
    const pad = Math.round(fontSize * 0.7);
    const x = Math.max(0, Math.round(width - pad - text.length * fontSize * 0.6));
    const y = Math.max(0, Math.round(height - pad - fontSize));
    const strokeWidth = Math.max(1, Math.round(fontSize * 0.08));

    const watermarkSvg = Buffer.from(
      `<svg width="${width}" height="${height}" xmlns="http://www.w3.org/2000/svg">
        <text x="${x}" y="${y + fontSize}" font-family="sans-serif" font-size="${fontSize}" ` +
      `font-weight="bold" fill="#ffffff" stroke="#000000" stroke-width="${strokeWidth}" ` +
      `paint-order="stroke" stroke-linejoin="round">${text}</text>
      </svg>`
    );

    // 3. Composite the watermark, then convert to WebP to keep files small for
    //    fast frontend loads.
    const processed = await sharp(oriented.data)
      .composite([{ input: watermarkSvg, top: 0, left: 0 }])
      .webp()
      .toBuffer();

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

async function orientImage(bytes: Uint8Array) {
  try {
    return await sharp(Buffer.from(bytes)).rotate().toBuffer({ resolveWithObject: true });
  } catch {
    return null;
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
