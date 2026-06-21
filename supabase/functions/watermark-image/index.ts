// @ts-nocheck
import { serve } from "https://deno.land/std@0.177.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import sharp from "npm:sharp";
import { Buffer } from "node:buffer";

const supabaseUrl = Deno.env.get("SUPABASE_URL")!;
const supabaseKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const supabase = createClient(supabaseUrl, supabaseKey);

serve(async (req) => {
  let reqPayload: any;
  try {
    reqPayload = await req.json();
    const record = reqPayload.record;

    if (reqPayload.type !== 'INSERT' || !record || record.watermark_status !== 'pending') {
      return new Response("Ignored", { status: 200 });
    }

    const { id: mediaId, listing_id, storage_url, uploaded_by_id } = record;

    // 1. Fetch listing to get karta_id
    const { data: listing } = await supabase
      .from('listings')
      .select('property_metadata')
      .eq('id', listing_id)
      .single();

    const kartaId = listing?.property_metadata?.karta_id || 'UNKNOWN';

    // 2. Download original image
    const { data: fileData, error: downloadError } = await supabase
      .storage
      .from('media')
      .download(storage_url);

    if (downloadError || !fileData) throw new Error("Failed to download image: " + downloadError?.message);

    const arrayBuffer = await fileData.arrayBuffer();

    // 3. Create watermark SVG
    const platformName = Deno.env.get('PLATFORM_NAME') || 'KirayLink';
    // Dynamically sized SVG to match image dimensions
    const meta = await sharp(new Uint8Array(arrayBuffer)).metadata();
    const width = meta.width || 800;
    const height = meta.height || 600;
    const fontSize = Math.floor(width * 0.05);

    const svgText = `
      <svg width="${width}" height="${height}">
        <text x="20" y="${fontSize + 20}" font-family="Arial" font-size="${fontSize}" font-weight="bold" fill="rgba(255, 255, 255, 0.5)">
          ${platformName}
        </text>
        <text x="${width - 20}" y="${height - 20}" text-anchor="end" font-family="Arial" font-size="${fontSize}" font-weight="bold" fill="rgba(255, 255, 255, 0.5)">
          ${kartaId}
        </text>
      </svg>
    `;

    // 4. Apply watermark using sharp
    const watermarkedBuffer = await sharp(new Uint8Array(arrayBuffer))
      .composite([{
        input: Buffer.from(svgText),
        gravity: 'center'
      }])
      .toBuffer();

    // 5. Upload watermarked image
    const ext = storage_url.split('.').pop() || 'jpg';
    const watermarkedPath = `watermarked/${listing_id}/${mediaId}.${ext}`;

    const { error: uploadError } = await supabase
      .storage
      .from('media')
      .upload(watermarkedPath, watermarkedBuffer, {
        contentType: fileData.type,
        upsert: true
      });

    if (uploadError) throw new Error("Failed to upload watermarked image: " + uploadError.message);

    // 6. Update DB
    const publicUrlRes = supabase.storage.from('media').getPublicUrl(watermarkedPath);

    await supabase
      .from('listing_media')
      .update({
        watermark_status: 'applied',
        watermarked_url: publicUrlRes.data.publicUrl
      })
      .eq('id', mediaId);

    return new Response(JSON.stringify({ success: true }), { headers: { "Content-Type": "application/json" } });

  } catch (error: any) {
    console.error(error);
    
    // Attempt to mark as failed
    try {
      if (reqPayload && reqPayload.record && reqPayload.record.id) {
        await supabase
          .from('listing_media')
          .update({ watermark_status: 'failed' })
          .eq('id', reqPayload.record.id);

        await supabase.from('audit_logs').insert({
          action: 'watermark_failed',
          entity_type: 'listing_media',
          entity_id: reqPayload.record.id,
          actor_id: reqPayload.record.uploaded_by_id || reqPayload.record.id, // fallback
          note: error.message
        });
      }
    } catch (e) {
      // ignore
    }

    return new Response(JSON.stringify({ error: error.message }), { status: 500, headers: { "Content-Type": "application/json" } });
  }
});
