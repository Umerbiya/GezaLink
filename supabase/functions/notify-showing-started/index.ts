// @ts-nocheck
// ============================================================================
// notify-showing-started — Supabase Edge Function
//
// Called by the partner-app immediately after start_broker_showing succeeds.
// Sends two real-time tenant notifications that the SQL RPC cannot:
//   1. SMS  — resends the 6-digit showing code ("Your rep has arrived…")
//   2. Expo push — push banner that appears even when the marketplace-app
//                  is backgrounded or closed.
//
// The in-app notification row is written by the SQL RPC so it is always
// committed before this function runs.
//
// Auth: the caller's JWT must match assigned_rep_id or assigned_broker_id.
//
// Deploy:
//   supabase functions deploy notify-showing-started --no-verify-jwt
// Required env vars (same as send-sms-hook):
//   SMS_PROVIDER              — africastalking | smsethiopia | http
//   AT_API_KEY / AT_USERNAME / AT_SENDER   (Africa's Talking)
//   SMS_ETHIOPIA_API_KEY / SMS_ETHIOPIA_API_URL  (SMS Ethiopia)
//   SMS_GATEWAY_URL / SMS_GATEWAY_TOKEN    (generic HTTP gateway)
// ============================================================================

import { serve } from "https://deno.land/std@0.177.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const EXPO_PUSH_URL = "https://exp.host/--/api/v2/push/send";
const JSON_CT = { "Content-Type": "application/json" };

// ── SMS helpers (mirrors send-sms-hook routing) ─────────────────────────────

function normalizeMsisdn(raw: string): string {
  const digits = raw.replace(/\D/g, "");
  if (digits.startsWith("251")) return digits;
  if (digits.startsWith("0")) return `251${digits.slice(1)}`;
  return `251${digits}`;
}

async function dispatchSms(to: string, message: string): Promise<void> {
  const provider = Deno.env.get("SMS_PROVIDER") ?? "africastalking";

  if (provider === "smsethiopia") {
    const apiKey = Deno.env.get("SMS_ETHIOPIA_API_KEY");
    if (!apiKey) throw new Error("SMS_ETHIOPIA_API_KEY not configured");
    const endpoint = Deno.env.get("SMS_ETHIOPIA_API_URL") ?? "https://smsethiopia.et/api/sms/send";
    const res = await fetch(endpoint, {
      method: "POST",
      headers: { "Content-Type": "application/json", KEY: apiKey },
      body: JSON.stringify({ msisdn: normalizeMsisdn(to), text: message }),
    });
    if (!res.ok) throw new Error(`SMS Ethiopia ${res.status}: ${await res.text()}`);
    return;
  }

  if (provider === "http") {
    const url = Deno.env.get("SMS_GATEWAY_URL");
    const token = Deno.env.get("SMS_GATEWAY_TOKEN");
    if (!url) throw new Error("SMS_GATEWAY_URL not configured");
    const res = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      body: JSON.stringify({ to, message }),
    });
    if (!res.ok) throw new Error(`SMS gateway ${res.status}: ${await res.text()}`);
    return;
  }

  // Africa's Talking (default)
  const apiKey = Deno.env.get("AT_API_KEY");
  const username = Deno.env.get("AT_USERNAME");
  const sender = Deno.env.get("AT_SENDER");
  if (!apiKey || !username) throw new Error("AT_API_KEY / AT_USERNAME not configured");
  const params = new URLSearchParams({ username, to, message });
  if (sender) params.set("from", sender);
  const url = username === "sandbox"
    ? "https://api.sandbox.africastalking.com/version1/messaging"
    : "https://api.africastalking.com/version1/messaging";
  const res = await fetch(url, {
    method: "POST",
    headers: { apiKey, "Content-Type": "application/x-www-form-urlencoded", Accept: "application/json" },
    body: params.toString(),
  });
  const text = await res.text();
  if (!res.ok) throw new Error(`Africa's Talking ${res.status}: ${text}`);
  if (/"status"\s*:\s*"Failed"/i.test(text)) throw new Error(`Africa's Talking delivery failed: ${text}`);
}

// ── Expo push ────────────────────────────────────────────────────────────────

function isExpoToken(t: string): boolean {
  return /^Exponent?PushToken\[.+\]$/.test(t);
}

async function sendExpoPush(tokens: string[], title: string, body: string, data: unknown): Promise<void> {
  if (tokens.length === 0) return;
  const messages = tokens.map((to) => ({ to, title, body, sound: "default", data, channelId: "default" }));
  const res = await fetch(EXPO_PUSH_URL, {
    method: "POST",
    headers: JSON_CT,
    body: JSON.stringify(messages),
  });
  if (!res.ok) throw new Error(`Expo push ${res.status}: ${await res.text()}`);
}

// ── Main handler ─────────────────────────────────────────────────────────────

serve(async (req: Request) => {
  if (req.method !== "POST") return new Response("Method Not Allowed", { status: 405 });

  const auth = req.headers.get("Authorization");
  if (!auth) return new Response("Unauthorized", { status: 401 });

  const supabaseUrl = Deno.env.get("SUPABASE_URL")!;
  const serviceKey  = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
  const anonKey     = Deno.env.get("SUPABASE_ANON_KEY")!;

  // Validate caller JWT — must be an authenticated Gezalink user.
  const userClient = createClient(supabaseUrl, anonKey, {
    global: { headers: { Authorization: auth } },
    auth: { persistSession: false },
  });
  const { data: { user } } = await userClient.auth.getUser();
  if (!user) return new Response("Unauthorized", { status: 401 });

  let showing_id: string;
  try {
    ({ showing_id } = await req.json());
    if (!showing_id) throw new Error();
  } catch {
    return new Response("showing_id required", { status: 400 });
  }

  const admin = createClient(supabaseUrl, serviceKey, { auth: { persistSession: false } });

  // Load showing — we need client_id, phone, verification_code, push tokens.
  const { data: sr } = await admin
    .from("showing_requests")
    .select(`
      id, status, client_id, assigned_rep_id, assigned_broker_id, verification_code,
      listing:listings!inner ( title ),
      lead:leads ( prospect_contact )
    `)
    .eq("id", showing_id)
    .single();

  if (!sr) return new Response("Not found", { status: 404 });

  // Only the assigned representative may trigger tenant notifications.
  if (sr.assigned_rep_id !== user.id && sr.assigned_broker_id !== user.id) {
    return new Response("Forbidden", { status: 403 });
  }
  if (sr.status !== "in_progress") {
    // Idempotent: if the showing isn't started yet, nothing to notify.
    return new Response(JSON.stringify({ skipped: true, reason: "not_in_progress" }), { status: 200, headers: JSON_CT });
  }

  const listingTitle: string = (sr.listing as any)?.title ?? "the property";
  const code: string | null  = sr.verification_code ?? null;

  const smsBody = code
    ? `Gezalink: Your representative has arrived at "${listingTitle}". Show them your code: ${code}. Do not share it with anyone else.`
    : `Gezalink: Your Gezalink representative has arrived at "${listingTitle}". Have your showing code ready.`;

  const pushTitle = "Representative arrived";
  const pushBody  = code
    ? `Your rep is at "${listingTitle}". Your code: ${code}`
    : `Your Gezalink rep has arrived at "${listingTitle}". Have your code ready.`;

  let smsSent   = false;
  let smsFailed = false;
  let pushSent  = false;
  const now = new Date().toISOString();

  if (sr.client_id) {
    // Resolve tenant phone: lead.prospect_contact → profile.phone_number
    const leadPhone = (sr.lead as any)?.prospect_contact ?? null;
    let tenantPhone: string | null = leadPhone;
    if (!tenantPhone) {
      const { data: profile } = await admin
        .from("profiles")
        .select("phone_number")
        .eq("id", sr.client_id)
        .single();
      tenantPhone = profile?.phone_number ?? null;
    }

    // ── SMS ────────────────────────────────────────────────────────────────
    if (tenantPhone) {
      try {
        await dispatchSms(tenantPhone, smsBody);
        await admin.from("notification_logs").insert({
          channel: "sms", status: "sent",
          recipient: tenantPhone, template: "showing_started",
          payload: { body: smsBody },
          entity_type: "showing_request", entity_id: showing_id,
          sent_at: now,
        });
        smsSent = true;
      } catch (e) {
        console.error("[notify-showing-started] SMS failed:", e);
        smsFailed = true;
        await admin.from("notification_logs").insert({
          channel: "sms", status: "failed",
          recipient: tenantPhone, template: "showing_started",
          payload: { body: smsBody },
          entity_type: "showing_request", entity_id: showing_id,
          failure_reason: String(e), failed_at: now, retry_count: 0,
        }).catch(() => {});
      }
    }

    // ── Expo push ──────────────────────────────────────────────────────────
    const { data: tokenRows } = await admin
      .from("device_push_tokens")
      .select("expo_token")
      .eq("profile_id", sr.client_id);

    const validTokens = ((tokenRows ?? []) as { expo_token: string }[])
      .map((r) => r.expo_token)
      .filter(isExpoToken);

    if (validTokens.length > 0) {
      try {
        await sendExpoPush(validTokens, pushTitle, pushBody, {
          deepLink: "/applications",
          template: "showing_started",
          showing_id,
        });
        pushSent = true;

        // Prune permanently-invalid tokens (best-effort).
        // (Full ticket scanning omitted for brevity — handled by the regular notifyInApp path.)
      } catch (e) {
        console.error("[notify-showing-started] Expo push failed:", e);
      }
    }
  }

  return new Response(
    JSON.stringify({ sms_sent: smsSent, sms_failed: smsFailed, push_sent: pushSent }),
    { status: 200, headers: JSON_CT },
  );
});
