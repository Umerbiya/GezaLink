'use server';

import { z } from 'zod';
import * as Sentry from '@sentry/nextjs';

import { ok, err, type ServerActionResult } from '../errors';
import { callRpc } from '../rpc';
import { logger } from '../logger';
import { getCurrentSystemConfig } from '../system-config-core';
import { checkRateLimit, getLeadSubmitLimit } from './rate-limit';
import {
  requirementFromSearchFilters,
  requirementIsEmpty,
  type PortalSearchFilters,
  type PropertyRequirement,
} from '../domain/requirement-criteria';

/**
 * The public marketplace entry points, all of which now produce an **Inquiry**
 * (implementation plan Stage 2, Phase 2.3).
 *
 * Replaces three files: `public/contact-attempt.ts`, `public/find-me.ts` and
 * `public/leads.ts`.
 *
 * ---------------------------------------------------------------------------
 * The one thing that actually changed: there is no second implementation
 * ---------------------------------------------------------------------------
 * Both of these paths used to exist **twice** — once as a Postgres function the
 * Expo app called, and once as a Prisma transcription the portal called. The two
 * copies had already drifted, and in ways nobody could see from either side:
 *
 * | | SQL `create_contact_attempt` | TS `createContactAttempt` |
 * |---|---|---|
 * | tier gate | `price < anti_leakage_threshold_etb`, recomputed per call | `listings.is_high_value`, the frozen column |
 * | config | the row whose id is `'GLOBAL_SETTINGS'` — the FIRST version | `getCurrentSystemConfig()` — the NEWEST version |
 * | identity | none | `resolveCustomerIdentity({ profileId })` |
 *
 * The tier row is the serious one: `system_configuration` is append-only
 * versioned, so after the first settings edit the two paths disagreed about
 * which listings are managed at all, and a threshold edit silently re-tiered
 * every existing listing for mobile callers only. Phase 2.3 resolves both
 * divergences in SQL (migration `20261002230000`, deviations 6 and 9) and this
 * module calls that one function, so the question cannot be answered two ways
 * again.
 *
 * Everything here therefore goes through `callRpc` with
 * `{ allowAnonymous: true }` — the option that exists for exactly these guest
 * flows — and holds no business logic of its own beyond input shaping.
 *
 * ---------------------------------------------------------------------------
 * Two rate limits, not one, and they are not redundant
 * ---------------------------------------------------------------------------
 * - `checkRateLimit(getLeadSubmitLimit())` is the **Upstash** limit: 5/IP/hour,
 *   shared with the other public write paths, and it fails **open** when Upstash
 *   is unconfigured so local and dev are never blocked.
 * - The RPC's own guards count rows in `inquiries` (device 10/h, contact 5/h,
 *   IP 30/h) and are **in the database**, so they hold for mobile callers too,
 *   who never pass through this file.
 *
 * The IP is read from `x-forwarded-for` and passed explicitly as `p_ip`: inside
 * Postgres the only source of a client IP is `current_setting('request.headers')`,
 * a PostgREST GUC that is always NULL under `rpc-core.ts#callRpcAs`. First hop
 * only, as `submit_lead` did with `split_part(..., ',', 1)`.
 *
 * ---------------------------------------------------------------------------
 * `recordContactInquiry` degrades, `submitFindMe` does not
 * ---------------------------------------------------------------------------
 * Both contracts are carried over unchanged, because both are deliberate.
 * `recordContactInquiry` always resolves `{ ok: true, ...channels }`: the
 * customer is already tapping Call, and a failure to *record* the tap must never
 * stop the call connecting. `submitFindMe` surfaces failures, because there is no
 * fallback channel at all — a customer told "we'll call you" when nothing was
 * stored would simply never hear back.
 *
 * `reUnlockContactLinks` (`public/leads.ts`) is **not** re-homed. §2.3 folds it
 * into `getContactChannels`, but it had zero importers repo-wide, so there was no
 * call site to migrate: it returned a per-lead SubCity Admin WhatsApp link, which
 * the managed-marketplace channels below replaced long ago.
 */

/**
 * Managed-marketplace "Talk to GezaLink" channels, resolved from the current
 * SystemConfiguration version. Nulls when a channel isn't configured yet.
 */
export interface ContactChannels {
  callCenterPhone: string | null;
  companyWhatsapp: string | null;
  companyTelegram: string | null;
}

/**
 * Result of recording a "Talk to GezaLink" inquiry on a managed listing.
 * Mirrors the mobile `services/contact.ts` shape: `ok` is always true so a
 * network or database hiccup never blocks the customer from actually reaching
 * us — the channels are returned regardless. `error` (a machine code) is set
 * only when the inquiry was NOT recorded server-side.
 */
export interface ContactInquiryResult extends ContactChannels {
  ok: true;
  inquiryId?: string;
  /** Machine code when nothing was recorded: LISTING_NOT_FOUND | NOT_HIGH_VALUE | RATE_LIMITED | INTERNAL. */
  error?: string;
}

/** The bare `RAISE EXCEPTION` text of `create_inquiry` -> this module's machine codes. */
const CONTACT_ERROR_CODES: Record<string, string> = {
  listing_not_found: 'LISTING_NOT_FOUND',
  not_high_value: 'NOT_HIGH_VALUE',
  rate_limited: 'RATE_LIMITED',
};

/**
 * The caller's IP, first hop only.
 *
 * `next/headers` is imported inside the function so this module can be loaded
 * outside a Next request. Outside one there is no request to attribute, and the
 * RPC's IP guard is skipped rather than keyed on a shared bucket — a guard that
 * counts every server-side caller as one client would lock the whole instance out.
 */
async function clientIp(): Promise<string | null> {
  try {
    const { headers } = await import('next/headers');
    const h = await headers();
    const fwd = h.get('x-forwarded-for');
    return fwd?.split(',')[0]?.trim() || null;
  } catch {
    return null;
  }
}

/**
 * The managed-marketplace contact channels for the "Talk to GezaLink" sheet.
 * Safe to expose publicly — these are company-owned numbers, not owner PII.
 *
 * `listingId` is accepted (§2.3 gives it one) but not yet used: the channels are
 * company-wide, and taking the argument now means the per-city routing Stage 3.7
 * may want does not change the signature at every call site.
 */
export async function getContactChannels(_listingId?: string): Promise<ContactChannels> {
  try {
    const config = await getCurrentSystemConfig();
    return {
      callCenterPhone: config.call_center_phone || null,
      companyWhatsapp: config.company_whatsapp || null,
      companyTelegram: config.company_telegram || null,
    };
  } catch (error: any) {
    logger.error({ action: 'getContactChannels', error_type: error?.name });
    return { callCenterPhone: null, companyWhatsapp: null, companyTelegram: null };
  }
}

/**
 * Record a managed-marketplace contact inquiry and return the channels to reach
 * us on — the web half of the `create_inquiry` RPC that `marketplace-app` calls.
 *
 * For a signed-in customer this also finds-or-creates their Customer and their
 * PropertyRequirement and shortlists the listing, all inside the RPC's single
 * transaction (D5). A guest gets an open inquiry with a TTL and no customer:
 * nothing is typed on this path, so there is no key to dedupe on.
 */
export async function recordContactInquiry(
  listingId: string,
  deviceId?: string,
): Promise<ContactInquiryResult> {
  const channels = await getContactChannels(listingId);
  const fallback = (error?: string): ContactInquiryResult => ({ ok: true, ...channels, error });

  return Sentry.startSpan({ name: 'recordContactInquiry', op: 'function' }, async () => {
    try {
      if (!z.string().uuid().safeParse(listingId).success) {
        return fallback('LISTING_NOT_FOUND');
      }

      // Upstash, 5/IP/hour. Fails open when unconfigured, so dev is never blocked.
      try {
        await checkRateLimit(getLeadSubmitLimit());
      } catch {
        return fallback('RATE_LIMITED');
      }

      const { data, error } = await callRpc<{ inquiry_id?: string } | null>(
        'create_inquiry',
        [
          { value: listingId, cast: 'uuid' },
          { value: deviceId || null, cast: 'text' },
          { value: await clientIp(), cast: 'text' },
        ],
        { allowAnonymous: true },
      );

      if (error) {
        // The bare code is preserved for the log; the caller sees the same
        // machine codes `createContactAttempt` returned, so neither UI changes.
        logger.info({ action: 'recordContactInquiry', success: false, reason: error.message });
        return fallback(CONTACT_ERROR_CODES[error.message] ?? 'INTERNAL');
      }

      logger.info({ action: 'recordContactInquiry', success: true, listing_id: listingId });
      return { ok: true, ...channels, inquiryId: data?.inquiry_id };
    } catch (e: any) {
      logger.error({
        action: 'recordContactInquiry',
        error_type: e?.name,
        stack_truncated: e?.stack?.slice(0, 500),
      });
      Sentry.captureException(e);
      return fallback('INTERNAL');
    }
  });
}

const findMeSchema = z.object({
  /** Whatever the client has; shape-tolerant, see requirementFromSearchFilters. */
  filters: z.any().optional(),
  savedSearchId: z.string().uuid().optional().nullable(),
  name: z.string().trim().min(1).max(120).optional().nullable(),
  phone: z.string().trim().max(40).optional().nullable(),
  whatsapp: z.string().trim().max(40).optional().nullable(),
  telegram: z.string().trim().max(64).optional().nullable(),
  occupantCount: z.number().int().min(1).max(50).optional().nullable(),
  moveInFrom: z.string().trim().max(40).optional().nullable(),
  moveInTo: z.string().trim().max(40).optional().nullable(),
  notes: z.string().trim().max(2000).optional().nullable(),
  deviceId: z.string().trim().max(128).optional().nullable(),
});

export type SubmitFindMeInput = z.input<typeof findMeSchema>;

/** The bare RPC code -> the message the find-me form renders. */
const FIND_ME_MESSAGES: Record<string, string> = {
  contact_required: 'Enter a phone, WhatsApp or Telegram contact so we can reach you.',
  rate_limited: 'Too many requests. Please wait a little and try again.',
  sub_city_required: 'Choose an area so we know where to look.',
  invalid_phone: 'That phone number does not look right.',
  invalid_telegram: 'That Telegram handle does not look right.',
};

/** An ISO date string, or null — the RPC's `date` arguments are strict. */
function isoDate(v: string | null | undefined): string | null {
  if (!v) return null;
  const d = new Date(v);
  return Number.isNaN(d.getTime()) ? null : d.toISOString().slice(0, 10);
}

/**
 * Record a find-me brief: a Customer and a **new** PropertyRequirement, with a
 * `find_me` Inquiry linked to it.
 *
 * Always a new requirement, never an attach to an open one (D5): a find-me is an
 * explicit new brief, which is why the old "merge into the customer's pending
 * `property_requests` row" branch is gone. `merged` is kept in the return shape
 * because the installed mobile builds read it, and is now always `false`.
 */
export async function submitFindMe(
  input: SubmitFindMeInput,
): Promise<ServerActionResult<{ requestId: string; merged: boolean }>> {
  return Sentry.startSpan({ name: 'submitFindMe', op: 'function' }, async () => {
    const parsed = findMeSchema.safeParse(input);
    if (!parsed.success) return err('VALIDATION_ERROR', 'Please check the details and try again.');
    const v = parsed.data;

    // One contact is the one hard requirement: a brief nobody can be rung back
    // about is unworkable. Checked here as well as in SQL so the form can say
    // which field is wrong without a round trip.
    const contact = v.phone || v.whatsapp || v.telegram || null;
    if (!contact) return err('VALIDATION_ERROR', FIND_ME_MESSAGES.contact_required);

    const criteria: PropertyRequirement = requirementFromSearchFilters(
      v.filters as PortalSearchFilters | undefined,
    );
    const moveInFrom = isoDate(v.moveInFrom);
    const moveInTo = isoDate(v.moveInTo);
    const notes = v.notes || null;

    // Something to act on: a filter constraint, free text, or a move-in /
    // occupancy fact. All three empty is a blank form, not a brief.
    if (requirementIsEmpty(criteria) && !notes && !moveInFrom && !moveInTo && v.occupantCount == null) {
      return err('VALIDATION_ERROR', 'Tell us what you are looking for.');
    }

    try {
      // Upstash, 5/IP/hour, same envelope as the contact path. The RPC keeps its
      // own per-device guard (3/hour — a brief is considered, not a tap).
      try {
        await checkRateLimit(getLeadSubmitLimit());
      } catch {
        return err('VALIDATION_ERROR', FIND_ME_MESSAGES.rate_limited);
      }

      // Positional, in the order of the 18-argument signature. p_sub_city_name is
      // the web form's last argument and stays null: the portal holds the
      // sub-city as an id, where marketplace-app holds it as a name.
      const { data, error } = await callRpc<{ request_id?: string; merged?: boolean } | null>(
        'create_find_me_request',
        [
          { value: contact, cast: 'text' },
          { value: v.name || null, cast: 'text' },
          { value: criteria.purpose, cast: 'text' },
          { value: criteria.property_types?.length ? criteria.property_types : null, cast: 'text[]' },
          { value: criteria.sub_city_id, cast: 'uuid' },
          { value: criteria.budget_min, cast: 'numeric' },
          { value: criteria.budget_max, cast: 'numeric' },
          { value: criteria.bedrooms_min, cast: 'integer' },
          { value: criteria.bathrooms_min, cast: 'integer' },
          { value: criteria.area_min, cast: 'integer' },
          { value: criteria.area_max, cast: 'integer' },
          { value: moveInFrom, cast: 'date' },
          { value: moveInTo, cast: 'date' },
          { value: v.occupantCount ?? null, cast: 'integer' },
          { value: notes, cast: 'text' },
          { value: v.savedSearchId || null, cast: 'uuid' },
          { value: v.deviceId || null, cast: 'text' },
          { value: null, cast: 'text' },
        ],
        { allowAnonymous: true },
      );

      if (error) {
        const message = FIND_ME_MESSAGES[error.message];
        if (message) return err('VALIDATION_ERROR', message);
        logger.error({ action: 'submitFindMe', success: false, reason: error.message });
        return err('INTERNAL', 'Could not submit your request. Please try again.');
      }

      if (!data?.request_id) {
        logger.error({ action: 'submitFindMe', success: false, reason: 'no_request_id' });
        return err('INTERNAL', 'Could not submit your request. Please try again.');
      }

      logger.info({ action: 'submitFindMe', success: true });
      return ok({ requestId: data.request_id, merged: data.merged ?? false });
    } catch (e: any) {
      logger.error({
        action: 'submitFindMe',
        error_type: e?.name,
        stack_truncated: e?.stack?.slice(0, 500),
      });
      Sentry.captureException(e);
      return err('INTERNAL', 'Could not submit your request. Please try again.');
    }
  });
}
