import { NextResponse } from 'next/server';
import sharp from 'sharp';
import { uploadProcessedMedia } from '@Gezalink/api';

// sharp is a native module — force the Node.js runtime (not Edge).
export const runtime = 'nodejs';

const MAX_BYTES = 5 * 1024 * 1024; // 5MB
// Formats we accept as *input*. Validation is done on the decoded image's real
// format (magic bytes via sharp), never on the client-supplied Content-Type.
const ALLOWED_INPUT_FORMATS = new Set(['jpeg', 'png', 'webp']);

/**
 * Receives a single raw image via multipart/form-data and runs the full
 * processing pipeline before it is saved:
 *   1. Strict server-side file-type validation (real image format, not the mime hint).
 *   2. Watermark every image with a "GezaLink" text mark (visible but unobtrusive).
 *   3. Convert to WebP.
 *   4. Compress to keep files small for fast frontend loads.
 * Only the processed WebP is ever persisted — the original is never stored.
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

    const inputBuffer = Buffer.from(await file.arrayBuffer());

    // 1. Validate the *actual* image by decoding its header. A renamed .exe or a
    //    corrupt file throws here and is rejected — the client mime type is ignored.
    let format: string | undefined;
    try {
      format = (await sharp(inputBuffer).metadata()).format;
    } catch {
      return NextResponse.json({ error: 'File is not a readable image' }, { status: 400 });
    }
    if (!format || !ALLOWED_INPUT_FORMATS.has(format)) {
      return NextResponse.json({ error: 'Only JPEG, PNG, or WebP images are allowed' }, { status: 400 });
    }

    // Normalise EXIF orientation first, then read the *displayed* dimensions so the
    // watermark overlay lines up regardless of the camera rotation flag.
    const oriented = await sharp(inputBuffer).rotate().toBuffer();
    const meta = await sharp(oriented).metadata();
    const width = meta.width ?? 1200;
    const height = meta.height ?? 800;

    // 2. Build a "GezaLink" watermark sized relative to the image (~4.5% of width),
    //    anchored bottom-right, semi-transparent with a subtle dark stroke so it stays
    //    legible on both light and dark photos without dominating them.
    const fontSize = Math.max(18, Math.round(width * 0.045));
    const pad = Math.round(fontSize * 0.7);
    const watermarkSvg = Buffer.from(
      `<svg width="${width}" height="${height}" xmlns="http://www.w3.org/2000/svg">` +
        `<text x="${width - pad}" y="${height - pad}" text-anchor="end" ` +
        `font-family="Arial, Helvetica, sans-serif" font-size="${fontSize}" font-weight="bold" ` +
        `fill="rgba(255,255,255,0.55)" stroke="rgba(0,0,0,0.30)" stroke-width="1" ` +
        `paint-order="stroke">GezaLink</text>` +
        `</svg>`,
    );

    // 3 + 4. Composite the watermark, convert to WebP and compress. quality 78 is a
    //         good size/quality trade-off; effort 4 balances CPU vs. compression.
    const processed = await sharp(oriented)
      .composite([{ input: watermarkSvg, top: 0, left: 0 }])
      .webp({ quality: 78, effort: 4 })
      .toBuffer();

    // Hand off to the api package for authorization + storage upload + DB write.
    const result = await uploadProcessedMedia(listingId, new Uint8Array(processed));
    if (result.error || !result.data) {
      return NextResponse.json({ error: result.error?.message ?? 'Failed to save image' }, { status: 400 });
    }

    return NextResponse.json({ data: result.data });
  } catch (e: any) {
    console.error('[media upload]', e);
    return NextResponse.json({ error: 'An unexpected error occurred' }, { status: 500 });
  }
}
