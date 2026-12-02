/**
 * The moderation console's vocabulary as pure data and functions (S3.3), so `moderation.test.ts` can pin it and the two
 * components stay layout only: tab names, the rejection reasons a moderator picks from, the badge names a lister's verified
 * kinds earn, how long a listing has waited, and one plain sentence per automated check.
 *
 * Badge names follow decision D17 and spec `roles-and-permissions.md` §5: a badge is derived from verifications, never stored
 * or bought. The derivation is the SQL `_profile_trust_badges` (S3.4); the staff reads of the console return the kinds that
 * count and `trustBadgesFromKinds` (`@Gezalink/ui-web/badges`) names them, drawn by the shared `TrustBadge` component.
 */

import { trustBadgesFromKinds, type TrustBadgeName } from '@Gezalink/ui-web/badges';

export const MODERATION_TABS = [
  { key: 'pending', label: 'Pending', hint: 'Waiting for a decision, oldest first' },
  { key: 'spot_check', label: 'Spot-check', hint: 'Auto-published listings sampled for a second look' },
  { key: 'rejected', label: 'Rejected', hint: 'Sent back to the lister to fix' },
  { key: 'removed', label: 'Removed', hint: 'Taken down by a moderator' },
] as const;
export type ModerationTabKey = (typeof MODERATION_TABS)[number]['key'];

export function parseTab(value: string | string[] | undefined): ModerationTabKey {
  const v = Array.isArray(value) ? value[0] : value;
  return MODERATION_TABS.find((t) => t.key === v)?.key ?? 'pending';
}

export function parsePage(value: string | string[] | undefined): number {
  const n = Number(Array.isArray(value) ? value[0] : value);
  return Number.isInteger(n) && n >= 1 && n <= 10_000 ? n : 1;
}

/** Spec `listing-lifecycle.md` §2, the codes `rejectListing` accepts. `other` needs a note. */
export const REJECTION_REASONS = [
  { code: 'incomplete_info', label: 'Incomplete information', hint: 'Required details are missing or too thin' },
  { code: 'poor_photos', label: 'Poor photos', hint: 'Blurry, dark, too small or not of the property' },
  { code: 'duplicate', label: 'Duplicate', hint: 'The same property is already listed' },
  { code: 'misleading_price', label: 'Misleading price', hint: 'The price does not match the property or the market' },
  { code: 'prohibited_content', label: 'Prohibited content', hint: 'Contact details, scam wording or other content that is not allowed' },
  { code: 'wrong_category', label: 'Wrong category', hint: 'Purpose or type does not match the property' },
  { code: 'suspected_fraud', label: 'Suspected fraud', hint: 'The listing may not be genuine' },
  { code: 'other', label: 'Other', hint: 'Explain in the note' },
] as const;

export function rejectionLabel(code: string): string {
  return REJECTION_REASONS.find((r) => r.code === code)?.label ?? code.replace(/_/g, ' ');
}

/** `listings.rejection_reason` for a rejection holds `code` or `code: note`. */
export function splitRejection(stored: string | null | undefined): { code: string; note: string | null } | null {
  if (!stored) return null;
  const i = stored.indexOf(': ');
  return i === -1 ? { code: stored, note: null } : { code: stored.slice(0, i), note: stored.slice(i + 2) };
}

/**
 * The verification kinds that count today (approved, not expired: the same predicate as the SQL `_profile_trust_badges`) -> the
 * trust badges, strongest first (D17, S3.4). The moderator sees the phone badge too, which a listing card never shows.
 */
export function trustBadges(kinds: readonly string[]): TrustBadgeName[] {
  return trustBadgesFromKinds(kinds);
}

export interface QueueAge {
  /** `3h`, `2d 4h`, `just now`. */
  label: string;
  /** `ok` under a day, `slow` up to three days, `late` past that. */
  tone: 'ok' | 'slow' | 'late';
}

const HOUR = 3_600_000;
const DAY = 24 * HOUR;

export function queueAge(since: string | Date, now: number = Date.now()): QueueAge {
  const ms = Math.max(now - new Date(since).getTime(), 0);
  const tone = ms < DAY ? 'ok' : ms <= 3 * DAY ? 'slow' : 'late';
  if (ms < 60_000) return { label: 'just now', tone };
  if (ms < HOUR) return { label: `${Math.floor(ms / 60_000)}m`, tone };
  if (ms < DAY) return { label: `${Math.floor(ms / HOUR)}h`, tone };
  const days = Math.floor(ms / DAY);
  const hours = Math.floor((ms % DAY) / HOUR);
  return { label: hours > 0 && days < 7 ? `${days}d ${hours}h` : `${days}d`, tone };
}

// ---------------------------------------------------------------------------------------------
// Check cards
// ---------------------------------------------------------------------------------------------

export const CHECK_TITLES: Record<string, string> = {
  required_fields: 'Required fields',
  text_policy: 'Text policy',
  duplicate_photos: 'Duplicate photos',
  duplicate_listing: 'Duplicate listing',
  price_sanity: 'Price sanity',
  image_quality: 'Image quality',
};

type Details = Record<string, unknown>;
const list = (v: unknown): string[] => (Array.isArray(v) ? v.map((x) => (typeof x === 'string' ? x : String((x as { text?: unknown })?.text ?? x))) : []);
const count = (v: unknown): number => (Array.isArray(v) ? v.length : 0);
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const humanize = (s: string) => s.replace(/_/g, ' ');

/** One short sentence per finding, for the check card. A passing check has none. */
export function describeCheck(name: string, status: string, details: Details): string[] {
  if (status === 'pass' && name !== 'price_sanity') return [];
  switch (name) {
    case 'required_fields':
      return [`Missing: ${list(details.missing).map(humanize).join(', ') || 'something required'}`];
    case 'text_policy': {
      const out: string[] = [];
      if (count(details.banned)) out.push(`Blocked wording: ${list(details.banned).join(', ')}`);
      if (count(details.flagged)) out.push(`Flagged wording: ${list(details.flagged).join(', ')}`);
      if (count(details.contacts)) {
        out.push(`Contact details in the text: ${list(details.contacts).map((c) => `"${c}"`).join(', ')}`);
      }
      return out;
    }
    case 'duplicate_photos': {
      const out: string[] = [];
      const matched = count(details.matched_media_ids);
      if (matched) out.push(`${plural(matched, 'photo')} also on another owner's live listing (compared below)`);
      const pending = count(details.pending_media_ids);
      if (pending) out.push(`${plural(pending, 'photo')} not analysed yet. Re-run the checks in a few minutes.`);
      return out;
    }
    case 'duplicate_listing': {
      const m = Array.isArray(details.matches) ? (details.matches as { title?: string; similarity?: number }[]) : [];
      return m.map((x) => `Looks like the lister's other listing "${x.title ?? ''}" (${Math.round((x.similarity ?? 0) * 100)}% similar title)`);
    }
    case 'price_sanity': {
      if (details.insufficient_data) return [`Not enough comparable listings to judge (${details.sample ?? 0} found)`];
      if (status === 'pass') return [];
      const band = details.band as { low?: number; high?: number } | undefined;
      const side = details.below_market ? 'below' : 'above';
      return [`Price is ${side} the usual range${band ? ` (${band.low} to ${band.high} ETB)` : ''}`];
    }
    case 'image_quality': {
      const out: string[] = [];
      const low = count(details.low_resolution_media_ids);
      if (low) out.push(`${plural(low, 'photo')} below ${String(details.min_resolution ?? '800x600').replace('x', ' x ')}`);
      const blank = count(details.blank_media_ids);
      if (blank) out.push(`${plural(blank, 'blank photo')}`);
      const pending = count(details.pending_media_ids);
      if (pending) out.push(`${plural(pending, 'photo')} not analysed yet`);
      return out;
    }
    default:
      return [];
  }
}

export function checkSummaryLabel(c: { pass: number; warn: number; fail: number }): string {
  if (c.pass + c.warn + c.fail === 0) return 'Not checked';
  const parts = [c.fail && `${c.fail} fail`, c.warn && `${c.warn} warn`, c.pass && `${c.pass} pass`].filter(Boolean);
  return parts.join(', ');
}

/** The audit actions the activity list shows, in words. */
export const DECISION_LABELS: Record<string, string> = {
  listing_approved: 'Approved by a moderator',
  listing_auto_published: 'Published automatically',
  listing_rejected: 'Rejected',
  listing_removed: 'Removed',
  listing_spot_checked: 'Spot-checked',
};

export function decisionLabel(action: string): string {
  return DECISION_LABELS[action] ?? action.replace(/_/g, ' ');
}
