// @ts-nocheck
// Supabase "Send SMS" auth hook (project.md §2.6.6).
// Routes phone OTP delivery through a local Ethiopian gateway (Africa's Talking by
// default, or a generic HTTP gateway) instead of Twilio, which serves Ethiopian
// numbers poorly/expensively.
//
// Deploy:  supabase functions deploy send-sms-hook --no-verify-jwt
// Then set it as the "Send SMS" hook in Auth → Hooks (see README.md).
import { serve } from "https://deno.land/std@0.177.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { normalizeMsisdn } from "./phone.ts";
import { isSmsEthiopiaDelivered, type SmsEthiopiaResponse } from "./sms-response.ts";

const JSON_HEADERS = { "Content-Type": "application/json" };

// Best-effort delivery audit (project.md §4.6). Writes one notification_logs row per SMS attempt
// so we can track cost (row count / segments) and debug failures. Runs as service_role (bypasses
// RLS). NEVER throws — a logging failure must not affect OTP delivery, and we deliberately do NOT
// store the message body, since it contains the OTP.
async function logSmsDelivery(opts: {
  recipient: string;
  provider: string;
  segments: number;
  status: "sent" | "failed";
  retryCount: number; // number of retries beyond the first attempt
  failureReason?: string;
  alertSent?: boolean; // true once a Super Admin alert has been raised for this failure
}): Promise<void> {
  const url = Deno.env.get("SUPABASE_URL");
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!url || !serviceKey) {
    console.error("[notification-log] SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY unavailable; skipping audit row");
    return;
  }
  try {
    const admin = createClient(url, serviceKey, { auth: { persistSession: false } });
    const now = new Date().toISOString();
    const { error } = await admin.from("notification_logs").insert({
      channel: "sms",
      status: opts.status,
      recipient: opts.recipient,
      template: "auth_otp",
      payload: { provider: opts.provider, segments: opts.segments }, // no OTP body stored
      sent_at: opts.status === "sent" ? now : null,
      failed_at: opts.status === "failed" ? now : null,
      failure_reason: opts.failureReason ?? null,
      retry_count: opts.retryCount,
      alert_sent: opts.alertSent ?? false,
    });
    if (error) console.error("[notification-log] insert failed:", error.message);
  } catch (err) {
    console.error("[notification-log] unexpected error:", String(err));
  }
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

// Route a single send to the configured provider (function declarations below are hoisted).
async function dispatchSms(provider: string, to: string, message: string): Promise<void> {
  if (provider === "smsethiopia") return await sendViaSmsEthiopia(to, message);
  if (provider === "http") return await sendViaHttpGateway(to, message);
  return await sendViaAfricasTalking(to, message);
}

type SendOutcome =
  | { ok: true; attempts: number }
  | { ok: false; attempts: number; error: string };

// Bounded inline retry. The Send SMS hook is synchronous and GoTrue times it out (~5s), so we keep
// attempts small and backoff short — SMS_MAX_ATTEMPTS defaults to 2 (one retry). A transient blip is
// retried here; a hard failure still returns 500 to GoTrue, and the user can also use "Resend".
async function sendWithRetry(provider: string, to: string, message: string): Promise<SendOutcome> {
  const maxAttempts = Math.max(1, Number(Deno.env.get("SMS_MAX_ATTEMPTS") ?? "2"));
  const backoffMs = Math.max(0, Number(Deno.env.get("SMS_RETRY_BACKOFF_MS") ?? "300"));
  let lastError = "unknown error";

  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      await dispatchSms(provider, to, message);
      return { ok: true, attempts: attempt };
    } catch (err) {
      lastError = String(err);
      console.error(`[send-sms-hook] attempt ${attempt}/${maxAttempts} failed:`, lastError);
      // NOTE: if a send actually reached the provider but its response was lost, a retry sends the
      // same code again (a duplicate SMS, not a security issue). Acceptable for OTP.
      if (attempt < maxAttempts) await sleep(backoffMs * attempt); // linear backoff
    }
  }
  return { ok: false, attempts: maxAttempts, error: lastError };
}

function base64ToBytes(b64: string): Uint8Array {
  return Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
}

// Standard Webhooks signature verification (the scheme Supabase auth hooks use).
async function isValidSignature(secret: string, headers: Headers, body: string): Promise<boolean> {
  const id = headers.get("webhook-id");
  const timestamp = headers.get("webhook-timestamp");
  const signatureHeader = headers.get("webhook-signature");
  if (!id || !timestamp || !signatureHeader) return false;

  const rawSecret = secret.replace(/^v1,/, "").replace(/^whsec_/, "");
  const key = await crypto.subtle.importKey(
    "raw",
    base64ToBytes(rawSecret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const signed = new TextEncoder().encode(`${id}.${timestamp}.${body}`);
  const mac = await crypto.subtle.sign("HMAC", key, signed);
  const expected = btoa(String.fromCharCode(...new Uint8Array(mac)));

  // Header is a space-separated list of "v1,<base64sig>" entries.
  return signatureHeader
    .split(" ")
    .some((entry) => entry.split(",")[1] === expected);
}

async function sendViaAfricasTalking(to: string, message: string): Promise<void> {
  const apiKey = Deno.env.get("AT_API_KEY");
  const username = Deno.env.get("AT_USERNAME");
  const sender = Deno.env.get("AT_SENDER"); // optional alphanumeric sender id
  if (!apiKey || !username) throw new Error("AT_API_KEY / AT_USERNAME not configured");

  const params = new URLSearchParams({ username, to, message });
  if (sender) params.set("from", sender);

  const res = await fetch("https://api.africastalking.com/version1/messaging", {
    method: "POST",
    headers: {
      apiKey,
      "Content-Type": "application/x-www-form-urlencoded",
      Accept: "application/json",
    },
    body: params.toString(),
  });
  const text = await res.text();
  if (!res.ok) throw new Error(`Africa's Talking ${res.status}: ${text}`);
  // AT returns 201 with per-recipient status; treat a Failed recipient as an error.
  if (/"status"\s*:\s*"Failed"/i.test(text)) throw new Error(`Africa's Talking delivery failed: ${text}`);
}

async function sendViaHttpGateway(to: string, message: string): Promise<void> {
  const url = Deno.env.get("SMS_GATEWAY_URL");
  const token = Deno.env.get("SMS_GATEWAY_TOKEN");
  if (!url) throw new Error("SMS_GATEWAY_URL not configured");
  const res = await fetch(url, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: JSON.stringify({ to, message }),
  });
  if (!res.ok) throw new Error(`SMS gateway ${res.status}: ${await res.text()}`);
}

// SMS Ethiopia (https://smsethiopia.et) — a local Ethio Telecom-friendly gateway.
// Auth is a custom "KEY" header carrying the raw token (not "Authorization: Bearer …").
// Request body: { msisdn: "2519XXXXXXXX", text: "…" }.
// Success response is { "sent": true, "id": <n>, "description": "Accepted for delivery" }.
// Env contract:
//   SMS_ETHIOPIA_API_URL – override the default endpoint (optional)
//   SMS_ETHIOPIA_API_KEY – raw API token, sent in the "KEY" header (required)
async function sendViaSmsEthiopia(to: string, message: string): Promise<void> {
  const endpoint = Deno.env.get("SMS_ETHIOPIA_API_URL") ?? "https://smsethiopia.et/api/sms/send";
  const apiKey = Deno.env.get("SMS_ETHIOPIA_API_KEY");
  if (!apiKey) throw new Error("SMS_ETHIOPIA_API_KEY not configured");

  // Bare international MSISDN required by SMS Ethiopia (digits only, no '+'/spaces/dashes).
  const msisdn = normalizeMsisdn(to);

  let res: Response;
  try {
    res = await fetch(endpoint, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        KEY: apiKey,
      },
      body: JSON.stringify({ msisdn, text: message }),
    });
  } catch (err) {
    // Network-level failure (DNS/TLS/timeout) — no HTTP response at all.
    console.error(`[sms-ethiopia] network error sending to ${msisdn}:`, String(err));
    throw new Error(`SMS Ethiopia request failed: ${String(err)}`);
  }

  const raw = await res.text();

  if (!res.ok) {
    console.error(`[sms-ethiopia] HTTP ${res.status} sending to ${msisdn}: ${raw}`);
    throw new Error(`SMS Ethiopia HTTP ${res.status}: ${raw}`);
  }

  let parsed: SmsEthiopiaResponse;
  try {
    parsed = JSON.parse(raw);
  } catch {
    console.error(`[sms-ethiopia] non-JSON 2xx response for ${msisdn}: ${raw}`);
    throw new Error(`SMS Ethiopia returned a non-JSON response: ${raw}`);
  }

  // Accept {"sent":true,"description":"Accepted for delivery"} (and legacy
  // {"status":"success"}) as delivered — see isSmsEthiopiaDelivered.
  if (!isSmsEthiopiaDelivered(parsed)) {
    console.error(`[sms-ethiopia] delivery not successful for ${msisdn}: ${raw}`);
    throw new Error(`SMS Ethiopia delivery failed: ${parsed.message ?? parsed.description ?? raw}`);
  }
}

serve(async (req) => {
  if (req.method !== "POST") {
    return new Response(JSON.stringify({ error: { message: "Method not allowed" } }), {
      status: 405,
      headers: JSON_HEADERS,
    });
  }

  const body = await req.text();

  const secret = Deno.env.get("SEND_SMS_HOOK_SECRET");
  if (secret) {
    let valid = false;
    try {
      valid = await isValidSignature(secret, req.headers, body);
    } catch (err) {
      // A malformed SEND_SMS_HOOK_SECRET (not the "v1,whsec_<base64>" form Supabase issues)
      // makes atob()/importKey() throw. Return a clear, logged 401 instead of an opaque 500.
      console.error("[send-sms-hook] signature verification error:", String(err));
      return new Response(
        JSON.stringify({ error: { message: "Signature verification failed" } }),
        { status: 401, headers: JSON_HEADERS },
      );
    }
    if (!valid) {
      console.error("[send-sms-hook] rejected request: invalid webhook signature");
      return new Response(JSON.stringify({ error: { message: "Invalid signature" } }), {
        status: 401,
        headers: JSON_HEADERS,
      });
    }
  }

  let payload: any;
  try {
    payload = JSON.parse(body);
  } catch {
    return new Response(JSON.stringify({ error: { message: "Invalid JSON" } }), {
      status: 400,
      headers: JSON_HEADERS,
    });
  }

  const phone: string | undefined = payload?.user?.phone;
  const otp: string | undefined = payload?.sms?.otp;
  if (!phone || !otp) {
    return new Response(JSON.stringify({ error: { message: "Missing phone or otp" } }), {
      status: 400,
      headers: JSON_HEADERS,
    });
  }

  const to = phone.startsWith("+") ? phone : `+${phone}`;
  const message = `Your Gezalink verification code is ${otp}. It expires in 5 minutes. Do not share it.`;
  const provider = Deno.env.get("SMS_PROVIDER") ?? "africastalking";
  const segments = Math.ceil(message.length / 160);

  const outcome = await sendWithRetry(provider, to, message);

  if (!outcome.ok) {
    // All attempts exhausted — audit the failure and alert (project.md §4.6 "after N failures
    // alert Super Admin"). The alert action is the tagged log line below; wire it to email/Slack
    // as needed. alert_sent=true records that the alert was raised for this row.
    console.error(
      `[send-sms-hook][ALERT] OTP delivery to ${to} failed after ${outcome.attempts} attempt(s) ` +
      `via ${provider}: ${outcome.error}`,
    );
    await logSmsDelivery({
      recipient: to,
      provider,
      segments,
      status: "failed",
      retryCount: outcome.attempts - 1,
      failureReason: outcome.error,
      alertSent: true,
    });
    return new Response(JSON.stringify({ error: { message: `SMS delivery failed: ${outcome.error}` } }), {
      status: 500,
      headers: JSON_HEADERS,
    });
  }

  await logSmsDelivery({
    recipient: to,
    provider,
    segments,
    status: "sent",
    retryCount: outcome.attempts - 1,
  });

  // Empty JSON body signals success to GoTrue.
  return new Response("{}", { status: 200, headers: JSON_HEADERS });
});
