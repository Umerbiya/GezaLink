// @ts-nocheck
// ============================================================================
// notify-offer — Supabase Edge Function
//
// Called by the marketplace-app immediately after an offer RPC succeeds
// (submit_offer / respond_offer / withdraw_offer). The in-app notification row
// is always written by the SQL RPC first, so this function only sends the Expo
// push banner that shows even when the recipient's app is backgrounded/closed.
//
// It reads the offer + its latest round, resolves the counterparty (the party
// who did NOT act last), and pushes them a templated message. When the latest
// round is an `accept` on a single-unit listing, it also pushes every tenant
// whose competing offer was auto-declined.
//
// Auth: the caller's JWT must belong to a party of the offer (tenant or owner).
//
// Deploy:
//   supabase functions deploy notify-offer --no-verify-jwt
// Required env vars: SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, SUPABASE_ANON_KEY
// ============================================================================

import { serve } from "https://deno.land/std@0.177.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const EXPO_PUSH_URL = "https://exp.host/--/api/v2/push/send";
const JSON_CT = { "Content-Type": "application/json" };

function isExpoToken(t: string): boolean {
  return /^Exponent?PushToken\[.+\]$/.test(t);
}

function formatEtb(amount: string | number | null): string {
  if (amount == null) return "";
  const n = Number(amount);
  if (!Number.isFinite(n)) return "";
  return `${Math.round(n).toLocaleString("en-US")} ETB`;
}

async function sendExpoPush(
  admin: ReturnType<typeof createClient>,
  recipientId: string,
  title: string,
  body: string,
  data: unknown,
): Promise<boolean> {
  const { data: tokenRows } = await admin
    .from("device_push_tokens")
    .select("expo_token")
    .eq("profile_id", recipientId);

  const tokens = ((tokenRows ?? []) as { expo_token: string }[])
    .map((r) => r.expo_token)
    .filter(isExpoToken);
  if (tokens.length === 0) return false;

  const messages = tokens.map((to) => ({ to, title, body, sound: "default", data, channelId: "default" }));
  const res = await fetch(EXPO_PUSH_URL, {
    method: "POST",
    headers: JSON_CT,
    body: JSON.stringify(messages),
  });
  if (!res.ok) {
    console.error(`[notify-offer] Expo push ${res.status}: ${await res.text()}`);
    return false;
  }
  return true;
}

// ── Main handler ─────────────────────────────────────────────────────────────

serve(async (req: Request) => {
  if (req.method !== "POST") return new Response("Method Not Allowed", { status: 405 });

  const auth = req.headers.get("Authorization");
  if (!auth) return new Response("Unauthorized", { status: 401 });

  const supabaseUrl = Deno.env.get("SUPABASE_URL")!;
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
  const anonKey = Deno.env.get("SUPABASE_ANON_KEY")!;

  const userClient = createClient(supabaseUrl, anonKey, {
    global: { headers: { Authorization: auth } },
    auth: { persistSession: false },
  });
  const { data: { user } } = await userClient.auth.getUser();
  if (!user) return new Response("Unauthorized", { status: 401 });

  let offer_id: string;
  try {
    ({ offer_id } = await req.json());
    if (!offer_id) throw new Error();
  } catch {
    return new Response("offer_id required", { status: 400 });
  }

  const admin = createClient(supabaseUrl, serviceKey, { auth: { persistSession: false } });

  // Load the offer + listing facts + the actor's display name.
  const { data: offer } = await admin
    .from("offers")
    .select(`
      id, listing_id, tenant_id, current_amount, status, last_actor_role,
      listing:listings!inner ( owner_id, local_broker_id, title, is_single_unit ),
      tenant:profiles ( full_name )
    `)
    .eq("id", offer_id)
    .single();

  if (!offer) return new Response("Not found", { status: 404 });

  const ownerId: string = (offer.listing as any)?.owner_id;
  const brokerId: string | null = (offer.listing as any)?.local_broker_id ?? null;
  // The non-tenant party is the managing broker on broker-managed listings, else the
  // owner — the same resolution respond_offer / get_offer_thread use. Keying on
  // owner_id alone 403'd broker callers and pushed the owner instead of the broker.
  const responderId: string = brokerId ?? ownerId;
  const listingTitle: string = (offer.listing as any)?.title ?? "the property";
  const isSingleUnit: boolean = !!(offer.listing as any)?.is_single_unit;
  const tenantName: string = (offer.tenant as any)?.full_name ?? "A tenant";

  // Caller must be a party to this offer (tenant or the resolved non-tenant party).
  if (user.id !== offer.tenant_id && user.id !== responderId) {
    return new Response("Forbidden", { status: 403 });
  }

  // Latest round determines the message + who acted last.
  const { data: lastEvent } = await admin
    .from("offer_events")
    .select("type, actor_role, amount")
    .eq("offer_id", offer_id)
    .order("created_at", { ascending: false })
    .limit(1)
    .single();

  const actorRole: string = lastEvent?.actor_role ?? offer.last_actor_role;
  const eventType: string = lastEvent?.type ?? "offer";
  const amount = lastEvent?.amount ?? offer.current_amount;

  // Notify the party who did NOT act last.
  const recipientId = actorRole === "tenant" ? responderId : offer.tenant_id;
  const actorLabel = actorRole === "tenant" ? tenantName : "The owner";

  let title = "Offer update";
  let body = "";
  switch (eventType) {
    case "offer":
      title = "New offer received";
      body = `${tenantName} offered ${formatEtb(amount)} on "${listingTitle}"`;
      break;
    case "counter":
      title = "New counter-offer";
      body = `${actorLabel} countered at ${formatEtb(amount)} on "${listingTitle}"`;
      break;
    case "accept":
      title = "Offer accepted";
      body = `${actorLabel} accepted your offer on "${listingTitle}"`;
      break;
    case "decline":
      title = "Offer declined";
      body = `${actorLabel} declined the offer on "${listingTitle}"`;
      break;
    case "withdraw":
      title = "Offer withdrawn";
      body = `${tenantName} withdrew their offer on "${listingTitle}"`;
      break;
    case "fell_through":
      title = "Arrangement fell through";
      body = `${actorLabel} reported the accepted offer on "${listingTitle}" fell through — not a rejection of your terms.`;
      break;
    default:
      body = `There's an update on your offer for "${listingTitle}"`;
  }

  const pushed = await sendExpoPush(admin, recipientId, title, body, {
    deepLink: `/offers/${offer_id}`,
    template: `offer_${eventType}`,
    offer_id,
  });

  // Accepting on a single-unit listing closes out the competing offers — push
  // each auto-declined tenant so they learn the listing is gone.
  let autoDeclinedPushed = 0;
  if (eventType === "accept" && isSingleUnit) {
    const { data: closed } = await admin
      .from("offers")
      .select("id, tenant_id")
      .eq("listing_id", offer.listing_id)
      .eq("status", "auto_declined")
      .neq("id", offer_id);

    for (const row of (closed ?? []) as { id: string; tenant_id: string }[]) {
      const ok = await sendExpoPush(
        admin,
        row.tenant_id,
        "Offer closed",
        `"${listingTitle}" is no longer available — another offer was accepted.`,
        { deepLink: `/offers/${row.id}`, template: "offer_auto_declined", offer_id: row.id },
      );
      if (ok) autoDeclinedPushed += 1;
    }
  }

  return new Response(
    JSON.stringify({ push_sent: pushed, auto_declined_pushed: autoDeclinedPushed }),
    { status: 200, headers: JSON_CT },
  );
});
