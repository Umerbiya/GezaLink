import { NextResponse } from 'next/server';

export async function GET() {
  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL ?? 'MISSING';
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY ?? 'MISSING';
  const projectRef = supabaseUrl.match(/https?:\/\/([^.]+)\.supabase\.co/)?.[1] ?? 'UNKNOWN';

  // Test the REST call
  let restResult = 'not tested';
  if (serviceKey !== 'MISSING') {
    try {
      const res = await fetch(
        `${supabaseUrl}/rest/v1/profiles?select=role&limit=3`,
        {
          headers: {
            'apikey': serviceKey,
            'Authorization': `Bearer ${serviceKey}`,
          },
        }
      );
      const body = await res.json();
      restResult = `status=${res.status} rows=${JSON.stringify(body).slice(0, 200)}`;
    } catch (e: any) {
      restResult = `error: ${e.message}`;
    }
  }

  return NextResponse.json({
    supabaseUrl: supabaseUrl.slice(0, 40),
    projectRef,
    serviceKeyPresent: serviceKey !== 'MISSING',
    serviceKeyLength: serviceKey.length,
    cookieName: `sb-${projectRef}-auth-token`,
    restResult,
  });
}
