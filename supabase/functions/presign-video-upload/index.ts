// Presigns direct-to-R2 video uploads for broker listing media.
//
// Authorization + the one-video-per-listing rule already happened in
// broker_request_video_upload (Postgres RPC) before this function is ever
// called — that RPC inserted a `pending` listing_media row and handed the
// client a `media_id` + `object_key`. This function only does the two things
// that need the AWS SDK (unavailable in plpgsql):
//
//   action: "presign"  — sign a PUT URL for the row's object_key.
//   action: "confirm"  — after the client's PUT to R2 succeeds, HeadObject
//                         the key to verify it actually exists and is within
//                         the 50MB cap (a presigned single PUT, unlike a
//                         presigned POST, cannot enforce a content-length
//                         range at the signature level — this is the actual
//                         enforcement point), then flips status to `ready`.
//                         Oversized/missing objects are deleted and the row
//                         is marked `failed`.
//
// Both actions re-check that the row belongs to the caller — this function
// uses the service-role key, so that check is the only thing standing
// between one broker and another broker's row.
//
// Deploy:  supabase functions deploy presign-video-upload
import { serve } from 'https://deno.land/std@0.177.0/http/server.ts';
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';
import {
  S3Client,
  PutObjectCommand,
  HeadObjectCommand,
  DeleteObjectCommand,
} from 'https://esm.sh/@aws-sdk/client-s3@3.658.0';
import { getSignedUrl } from 'https://esm.sh/@aws-sdk/s3-request-presigner@3.658.0';

const JSON_HEADERS = { 'Content-Type': 'application/json' };
const MAX_VIDEO_BYTES = 50 * 1024 * 1024;

function jsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: JSON_HEADERS });
}

function r2Client(): { client: S3Client; bucket: string } {
  const endpoint = Deno.env.get('R2_ENDPOINT');
  const bucket = Deno.env.get('R2_MEDIA_BUCKET');
  const accessKeyId = Deno.env.get('R2_ACCESS_KEY_ID');
  const secretAccessKey = Deno.env.get('R2_SECRET_ACCESS_KEY');
  if (!endpoint || !bucket || !accessKeyId || !secretAccessKey) {
    throw new Error('R2 is not configured (missing R2_ENDPOINT/R2_MEDIA_BUCKET/R2_ACCESS_KEY_ID/R2_SECRET_ACCESS_KEY)');
  }
  return {
    client: new S3Client({
      region: 'auto',
      endpoint,
      credentials: { accessKeyId, secretAccessKey },
      forcePathStyle: true,
    }),
    bucket,
  };
}

serve(async (req) => {
  if (req.method !== 'POST') {
    return jsonResponse({ error: 'method_not_allowed' }, 405);
  }

  const authHeader = req.headers.get('Authorization');
  if (!authHeader?.startsWith('Bearer ')) {
    return jsonResponse({ error: 'unauthorized' }, 401);
  }

  const supabaseUrl = Deno.env.get('SUPABASE_URL') ?? '';
  const serviceRoleKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '';
  if (!supabaseUrl || !serviceRoleKey) {
    return jsonResponse({ error: 'server_misconfigured' }, 500);
  }

  // One client authenticated as the caller (to resolve who they are), one as
  // service_role (to read/write listing_media regardless of RLS, after we've
  // done our own ownership check below).
  const callerClient = createClient(supabaseUrl, serviceRoleKey, {
    auth: { persistSession: false },
    global: { headers: { Authorization: authHeader } },
  });
  const { data: userData, error: userError } = await callerClient.auth.getUser(
    authHeader.replace('Bearer ', ''),
  );
  if (userError || !userData?.user) {
    return jsonResponse({ error: 'unauthorized' }, 401);
  }
  const callerId = userData.user.id;

  const admin = createClient(supabaseUrl, serviceRoleKey, { auth: { persistSession: false } });

  let body: { action?: string; media_id?: string };
  try {
    body = await req.json();
  } catch {
    return jsonResponse({ error: 'invalid_json' }, 400);
  }

  const { action, media_id } = body;
  if (!media_id || (action !== 'presign' && action !== 'confirm')) {
    return jsonResponse({ error: 'invalid_input' }, 400);
  }

  const { data: media, error: mediaError } = await admin
    .from('listing_media')
    .select('id, listing_id, storage_url, uploaded_by_id, media_type, status, size_bytes')
    .eq('id', media_id)
    .single();

  if (mediaError || !media) {
    return jsonResponse({ error: 'not_found' }, 404);
  }
  if (media.uploaded_by_id !== callerId || media.media_type !== 'video') {
    return jsonResponse({ error: 'forbidden' }, 403);
  }

  try {
    const { client, bucket } = r2Client();

    if (action === 'presign') {
      if (media.status !== 'pending') {
        return jsonResponse({ error: 'not_pending' }, 409);
      }
      const contentType = media.storage_url.endsWith('.webm') ? 'video/webm' : 'video/mp4';
      const cmd = new PutObjectCommand({
        Bucket: bucket,
        Key: media.storage_url,
        ContentType: contentType,
      });
      const uploadUrl = await getSignedUrl(client, cmd, { expiresIn: 300 });
      return jsonResponse({ upload_url: uploadUrl, content_type: contentType });
    }

    // action === 'confirm'
    let head;
    try {
      head = await client.send(new HeadObjectCommand({ Bucket: bucket, Key: media.storage_url }));
    } catch {
      await admin.from('listing_media').update({ status: 'failed' }).eq('id', media_id);
      return jsonResponse({ error: 'object_not_found', status: 'failed' }, 422);
    }

    const actualBytes = head.ContentLength ?? 0;
    if (actualBytes <= 0 || actualBytes > MAX_VIDEO_BYTES) {
      await client.send(new DeleteObjectCommand({ Bucket: bucket, Key: media.storage_url })).catch(() => {});
      await admin.from('listing_media').update({ status: 'failed' }).eq('id', media_id);
      return jsonResponse({ error: 'file_too_large', status: 'failed' }, 422);
    }

    await admin
      .from('listing_media')
      .update({ status: 'ready', size_bytes: actualBytes })
      .eq('id', media_id);
    return jsonResponse({ status: 'ready' });
  } catch (err) {
    console.error('[presign-video-upload]', err);
    return jsonResponse({ error: 'internal_error' }, 500);
  }
});
