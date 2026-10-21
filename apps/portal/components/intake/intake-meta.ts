/**
 * Shared vocabulary for the intake workspace (stage-3.md Phase 3.2).
 *
 */

export type SlaState = 'normal' | 'warning' | 'breached';

export const SLA_CLASSES: Record<SlaState, string> = {
  normal: 'bg-muted text-muted-foreground border-transparent',
  warning: 'bg-amber-500/10 text-amber-600 border-amber-500/20 dark:text-amber-400',
  breached: 'bg-red-500/10 text-red-600 border-red-500/20 dark:text-red-400',
};

export const SLA_LABEL: Record<SlaState, string> = {
  normal: 'On track',
  warning: 'Due soon',
  breached: 'Overdue',
};

export const CHANNEL_LABEL: Record<string, string> = {
  contact_property: 'Contact tap',
  send_offer: 'Offer',
  find_me: 'Find me',
  phone_call: 'Phone call',
  whatsapp: 'WhatsApp',
  telegram: 'Telegram',
  walk_in: 'Walk-in',
};

/** The channels an agent can log by hand (`domain/inquiries.ts#INBOUND_CHANNELS`). */
export const INBOUND_CHANNEL_OPTIONS = [
  { value: 'phone_call', label: 'Phone call' },
  { value: 'whatsapp', label: 'WhatsApp' },
  { value: 'telegram', label: 'Telegram' },
  { value: 'walk_in', label: 'Walk-in' },
] as const;

export const PROPERTY_TYPE_OPTIONS = [
  { value: 'house', label: 'House' },
  { value: 'apartment', label: 'Apartment' },
  { value: 'condo', label: 'Condo' },
  { value: 'commercial', label: 'Commercial' },
  { value: 'land', label: 'Land' },
] as const;

export const PURPOSE_OPTIONS = [
  { value: 'rent', label: 'Rent' },
  { value: 'sale', label: 'Buy' },
] as const;

export const REQUIREMENT_STATUS_LABEL: Record<string, string> = {
  new: 'New',
  qualifying: 'Qualifying',
  active: 'Active',
  paused: 'Paused',
  fulfilled: 'Fulfilled',
  cancelled: 'Cancelled',
  expired: 'Expired',
};

export function labelFor(options: ReadonlyArray<{ value: string; label: string }>, value: string | null | undefined): string {
  return options.find((o) => o.value === value)?.label ?? value ?? '—';
}

export function relativeAge(minutes: number): string {
  if (minutes < 1) return 'just now';
  if (minutes < 60) return `${minutes}m`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `${hours}h`;
  return `${Math.round(hours / 24)}d`;
}

export function formatEtb(value: string | number | null | undefined): string {
  if (value === null || value === undefined || value === '') return '—';
  const n = typeof value === 'number' ? value : Number(value);
  if (!Number.isFinite(n)) return String(value);
  return `${n.toLocaleString('en-US', { maximumFractionDigits: 0 })} ETB`;
}

/**
 * The sentence for an action's error.
 *
 * The domain layer's error `message` is the bare wire code
 * (`contact_belongs_to_other_customer`) because those strings are API — six
 * client copy maps key on them. A form still has to show a person something, so
 * the codes an intake agent can actually reach are given words here, and anything
 * else is shown as the code itself rather than hidden behind "something went
 * wrong": a code is searchable, a shrug is not.
 */
const ERROR_COPY: Record<string, string> = {
  forbidden: "You can't do that on this record.",
  offer_draft_not_found: 'That draft is no longer waiting for the customer.',
  link_rate_limited: 'Too many links sent for this offer. Try again later.',
  inquiry_already_handled: 'Someone has already handled this inquiry. Refresh to see the outcome.',
  inquiry_not_found: 'That inquiry no longer exists.',
  requirement_not_found: 'That requirement no longer exists.',
  requirement_closed: 'That requirement is closed, so it is read-only.',
  requirement_required: 'Pick a requirement to attach, or describe what the customer wants.',
  requirement_customer_mismatch: "That requirement belongs to a different customer.",
  contact_required: 'Add a phone number, WhatsApp, Telegram or email so we can tell who this is.',
  invalid_phone: "That doesn't look like a valid phone number.",
  invalid_email: "That doesn't look like a valid email address.",
  invalid_telegram: "That doesn't look like a valid Telegram handle.",
  customer_merged: 'That customer record was merged into another one. Search again.',
  customer_name_required: 'Add the customer’s name before qualifying — an advisor needs to know who to call.',
  purpose_required: 'Say whether they want to rent or buy before qualifying.',
  no_advisor_available:
    'The requirement is qualified, but no advisor is available right now. It stays in the inbox flagged “No advisor available” — pick one by hand, or try again later.',
  assignment_conflict: 'Another agent assigned an advisor first. Refresh to see who.',
  advisor_not_eligible: 'That advisor can’t take new work right now. Pick another.',
  sub_city_required: 'Pick a sub-city — more than one city is active, so a brief needs a place.',
  reason_required: 'A short note is required.',
  invalid_input: 'Check the highlighted fields and try again.',
  ASSIGNMENT_BLOCKED: 'Your account is blocked from new work.',

  // Showings (Phase 3.5) — what the executor, booker and closer can run into.
  not_executor: 'This showing is assigned to someone else, so only they can run it.',
  showing_not_found: 'That showing no longer exists.',
  already_finished: 'This showing is already finished.',
  already_started: 'The showing has already started, so it can no longer be rescheduled.',
  executor_frozen: 'The visit has started, so the executor can no longer be changed.',
  not_started: 'Start the showing before continuing.',
  code_mismatch: 'That code is not right. Ask the customer to check their SMS or notification.',
  no_code: 'No code was issued for this showing.',
  code_required: 'Verify the showing code before recording an outcome.',
  slot_taken: 'That slot is already taken.',
  slot_in_past: 'That slot has already passed.',

  // Agreements and the close (D10).
  not_agreement_capturer: 'Only the person who started this agreement, or the deal’s closer, can do this step.',
  offer_not_accepted: 'This offer is not an accepted offer, so there is nothing to capture or close.',
  invalid_state: 'That step is not next for this agreement. Refresh to see where it is.',
  agreement_frozen_field: 'The offer an agreement captures cannot be changed.',
  agreement_exists: 'An agreement has already been started for this offer.',
  agreement_not_found: 'That agreement no longer exists.',
  agreement_not_ready: 'The signed form has not been photographed yet. Capture it first, then close.',
  wrong_owner: 'This form’s code is not allocated to the person who started the agreement.',
  unknown_code: 'No Agreement Code with that serial exists.',
  code_voided: 'That Agreement Code has been voided.',
  code_already_consumed: 'That Agreement Code has already been used on a deal.',
  deal_exists: 'A deal has already been closed for this offer.',
};

export function describeError(error: { code: string; message: string } | null | undefined): string {
  if (!error) return 'Something went wrong.';
  return ERROR_COPY[error.message] ?? ERROR_COPY[error.code] ?? error.message;
}

// ---------------------------------------------------------------------------
// Inbox views
// ---------------------------------------------------------------------------

/**
 * The slices of the inbox the dashboard tiles open. A tile and the list it opens
 * are the same filter (`domain/intake-queues.ts#applyInboxFilters` over the same
 * row set the counts come from), so the number on a tile is the length of the
 * list behind it.
 */
export const INBOX_VIEWS = ['all', 'inquiries', 'new', 'qualifying', 'overdue', 'no_advisor'] as const;
export type InboxView = (typeof INBOX_VIEWS)[number];

export function parseInboxView(raw: string | string[] | undefined): InboxView {
  const v = Array.isArray(raw) ? raw[0] : raw;
  return (INBOX_VIEWS as readonly string[]).includes(v ?? '') ? (v as InboxView) : 'all';
}

export interface InboxViewFilters {
  kinds?: Array<'inquiry' | 'requirement'>;
  requirementStatuses?: Array<'new' | 'qualifying'>;
  sla?: SlaState[];
  awaitingAdvisor?: boolean;
}

export function filtersForView(view: InboxView): InboxViewFilters {
  switch (view) {
    case 'inquiries':
      return { kinds: ['inquiry'] };
    case 'new':
      return { requirementStatuses: ['new'] };
    case 'qualifying':
      return { requirementStatuses: ['qualifying'] };
    case 'overdue':
      return { sla: ['breached'] };
    case 'no_advisor':
      return { awaitingAdvisor: true };
    default:
      return {};
  }
}

/** "2BR rent · Bole · up to 25,000 ETB" — one line that tells an agent what the brief is. */
export function summarizeRequirement(r: {
  purpose: string | null;
  propertyTypes: string[];
  subCity: string | null;
  budgetMax: string | null;
  bedroomsMin: number | null;
}): string {
  const parts: string[] = [];
  const head = [
    r.bedroomsMin ? `${r.bedroomsMin}BR` : null,
    r.propertyTypes.length ? r.propertyTypes.map((t) => labelFor(PROPERTY_TYPE_OPTIONS, t).toLowerCase()).join('/') : null,
    r.purpose ? labelFor(PURPOSE_OPTIONS, r.purpose).toLowerCase() : null,
  ].filter(Boolean);
  if (head.length) parts.push(head.join(' '));
  if (r.subCity) parts.push(r.subCity);
  if (r.budgetMax) parts.push(`up to ${formatEtb(r.budgetMax)}`);
  return parts.length ? parts.join(' · ') : 'No criteria yet';
}

/** How a customer search was read, in one sentence — see `CustomerSearchInterpretation`. */
export function describeInterpretation(i: {
  phone: string | null;
  email: string | null;
  telegram: string | null;
  digit_fragment: string | null;
  name_term: string | null;
}): string | null {
  if (i.phone) return `We searched for ${i.phone}.`;
  if (i.email) return `We searched for ${i.email}.`;
  if (i.telegram) return `We searched for @${i.telegram}.`;
  if (i.digit_fragment) return `We searched for numbers ending ${i.digit_fragment}.`;
  if (i.name_term) return `We searched names for “${i.name_term}”.`;
  return null;
}
