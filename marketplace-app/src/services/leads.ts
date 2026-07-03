import { getDeviceId } from '@/lib/device-id';
import { isValidEthiopianPhone } from '@/lib/phone';
import { supabase } from '@/lib/supabase';
import type { LeadInput, RevealedContact } from '@/types/lead';
import type { ListingAgent } from '@/types/property';

/** Result of a lead submission. */
export interface SubmitLeadResult {
  ok: boolean;
  /** Contact channels unlocked on success (project.md §2.6.4). */
  reveal?: RevealedContact;
  error?: string;
}

interface SubmitLeadRpcResult {
  lead_id: string;
  routing_phone: string | null;
  routed_to: 'subcity' | 'owner';
}

/** Server error codes (RAISE messages) → friendly copy. */
const ERROR_MESSAGES: Record<string, string> = {
  tc_required: 'Please accept the terms to continue.',
  invalid_input: 'Please check your name and phone number.',
  listing_not_found: 'This listing is no longer available.',
  rate_limited: 'Too many requests. Please wait a bit and try again.',
  no_route: 'We could not route your request right now. Please try again later.',
};

function whatsappUrlFromPhone(phone?: string | null): string | undefined {
  if (!phone) return undefined;
  const digits = phone.replace(/\D/g, '');
  if (!digits) return undefined;
  const intl = digits.startsWith('0') ? `251${digits.slice(1)}` : digits;
  return `https://wa.me/${intl}`;
}

/** Fallback reveal built from the listing's agent (used when offline). */
function localReveal(agent?: ListingAgent): RevealedContact {
  const waNumber = agent?.whatsapp ?? agent?.phone.replace(/^0/, '251');
  return {
    agentName: agent?.name ?? 'Listing Agent',
    phone: agent?.phone,
    whatsappUrl: waNumber ? `https://wa.me/${waNumber.replace(/\D/g, '')}` : undefined,
    telegramUrl: agent?.telegram ? `https://t.me/${agent.telegram}` : undefined,
  };
}

/**
 * Submits a "Contact Agent" lead via the `submit_lead` RPC (project.md §2.6.4):
 * the server resolves the SubCity Admin routing, enforces anti-spam, and inserts
 * the `Lead`. Falls back to a local reveal only on network errors, so the UI keeps
 * working offline. `agent` supplies that fallback contact.
 */
export async function submitLead(
  input: LeadInput,
  agent?: ListingAgent,
): Promise<SubmitLeadResult> {
  if (!input.name.trim()) return { ok: false, error: 'Please enter your full name.' };
  if (!isValidEthiopianPhone(input.phone)) {
    return { ok: false, error: 'Enter a valid Ethiopian phone number.' };
  }
  if (!input.tcAccepted) {
    return { ok: false, error: 'Please accept the terms to continue.' };
  }

  const { data, error } = await supabase.rpc('submit_lead', {
    p_listing_id: input.listingId,
    p_name: input.name.trim(),
    p_contact: input.phone.trim(),
    p_email: input.email?.trim() || null,
    p_message: input.notes?.trim() || null,
    p_allow_direct_call: input.allowDirectCall,
    p_tc_accepted: input.tcAccepted,
    p_device_id: await getDeviceId(),
  });

  if (error) {
    const known = ERROR_MESSAGES[error.message];
    if (known) return { ok: false, error: known };
    // Network / unexpected error → degrade gracefully to a local reveal.
    return { ok: true, reveal: localReveal(agent) };
  }

  const result = data as SubmitLeadRpcResult | null;
  const routingPhone = result?.routing_phone ?? null;
  const routedToSubcity = result?.routed_to === 'subcity';

  const reveal: RevealedContact = {
    agentName: routedToSubcity ? 'KirayLink SubCity Office' : (agent?.name ?? 'Listing Agent'),
    phone: routingPhone ?? agent?.phone,
    whatsappUrl: whatsappUrlFromPhone(routingPhone) ?? localReveal(agent).whatsappUrl,
    telegramUrl: routedToSubcity
      ? undefined
      : agent?.telegram
        ? `https://t.me/${agent.telegram}`
        : undefined,
  };
  return { ok: true, reveal };
}
