/**
 * Contact reveal and analytics rules shared by the server, the portal and (copied, held equal by a fixture) the Expo app
 * (spec `engagement.md` §4 and §6, decision D13).
 *
 * Pure and dependency free. `packages/api-client/src/shared/contact.ts` carries the same functions for React Native, and
 * `__fixtures__/contact.json` holds both suites to the same answers. The SQL door (`_reveal_phone`) is the authority on who may see a number
 * and how many a day; this is what turns the number it returns into a Call, a WhatsApp and a Copy action, and shapes the analytics counters.
 */

/** The member may reveal this many distinct listings in 24 hours by default (`system_configuration.reveal_daily_limit`). */
export const REVEAL_DEFAULT_DAILY_LIMIT = 20;

export const LISTING_EVENT_LIMITS = {
  /** `_record_listing_events` refuses more than this many in one call. */
  maxBatch: 50,
  /** A client sends a batch at least this often while it has events, and at once when it has `maxBatch`. */
  flushIntervalMs: 5_000,
} as const;

export type ContactChannel = 'phone' | 'whatsapp' | 'telegram';
export type ListingEventSource = 'organic' | 'premium' | 'featured';
/** What a client may report. The server writes every other kind itself. */
export type ClientListingEventKind = 'impression' | 'view';

export interface ListingCounters {
  impressions: number;
  views: number;
  favorites: number;
  reveals: number;
  conversations: number;
  offers: number;
  viewings: number;
}

export const COUNTER_KEYS = ['impressions', 'views', 'favorites', 'reveals', 'conversations', 'offers', 'viewings'] as const satisfies ReadonlyArray<keyof ListingCounters>;

/**
 * The digits `wa.me` wants: country code first, no plus, no spaces. A stored number is already `+251...`; a local `09...` / `07...` or a bare
 * nine-digit mobile is given the Ethiopian code. Returns `null` for something that cannot be a phone number.
 */
export function phoneDigits(phone: string): string | null {
  const d = String(phone ?? '').replace(/[^0-9]/g, '');
  if (d.length === 12 && d.startsWith('251')) return d;
  if (d.length === 10 && d.startsWith('0')) return `251${d.slice(1)}`;
  if (d.length === 9 && (d.startsWith('9') || d.startsWith('7'))) return `251${d}`;
  if (d.length >= 8 && d.length <= 15 && String(phone).trim().startsWith('+')) return d;
  return null;
}

/** `tel:+251...`, or `null`. */
export function buildTelUrl(phone: string): string | null {
  const d = phoneDigits(phone);
  return d ? `tel:+${d}` : null;
}

/** The title with line breaks and quotes flattened, cut at 80 characters, so the prefill stays one tidy line. */
export function prefillTitle(title: string): string {
  const flat = String(title ?? '').replace(/[\r\n"“”]+/g, ' ').replace(/\s+/g, ' ').trim();
  return flat.length > 80 ? `${flat.slice(0, 79).trimEnd()}…` : flat;
}

/**
 * The WhatsApp message, in English and Amharic together (a seeker may not know which language the lister reads), naming the listing and,
 * when given, linking to it.
 */
export function buildWhatsappMessage(title: string, url?: string | null, reference?: string | null): string {
  const t = prefillTitle(title);
  const ref = reference ? ` (${reference})` : '';
  const lines = [
    `Hello, I am interested in your listing "${t}"${ref} on Gezalink.`,
    `ሰላም፣ በGezalink ላይ ያወጡትን "${t}"${ref} ማስታወቂያ በተመለከተ ማነጋገር እፈልጋለሁ።`,
  ];
  if (url) lines.push(url);
  return lines.join('\n');
}

/** `https://wa.me/<digits>?text=<prefill>`, or `null`. */
export function buildWhatsappUrl(phone: string, title: string, url?: string | null, reference?: string | null): string | null {
  const d = phoneDigits(phone);
  return d ? `https://wa.me/${d}?text=${encodeURIComponent(buildWhatsappMessage(title, url, reference))}` : null;
}

export const CONTACT_CHANNELS = ['phone', 'whatsapp', 'telegram'] as const;

/** A Telegram username as typed: `@name`, `t.me/name` or `https://t.me/name` all become `name`. Returns `null` for something that is not one. */
export function normalizeTelegramUsername(input: string): string | null {
  const u = String(input ?? '')
    .trim()
    .replace(/^(https?:\/\/)?(t\.me\/|telegram\.me\/)?@?/i, '');
  return /^[A-Za-z][A-Za-z0-9_]{4,31}$/.test(u) ? u : null;
}

/** `https://t.me/<username>`, or `null`. It opens the Telegram app when it is installed and the web client otherwise. */
export function buildTelegramUrl(username: string): string | null {
  const u = normalizeTelegramUsername(username);
  return u ? `https://t.me/${u}` : null;
}

/** What the number looks like on screen: `+251 911 22 33 44`. A number that does not parse is shown as it is. */
export function formatPhone(phone: string): string {
  const d = phoneDigits(phone);
  if (!d || !d.startsWith('251') || d.length !== 12) return String(phone ?? '');
  return `+251 ${d.slice(3, 6)} ${d.slice(6, 8)} ${d.slice(8, 10)} ${d.slice(10, 12)}`;
}

/** "Contacts" in the lister's analytics: a person who asked for the number or opened a thread (spec §4: a reveal counts). */
export function contactsOf(c: Pick<ListingCounters, 'reveals' | 'conversations'>): number {
  return c.reveals + c.conversations;
}

/** A part as a whole percent of a whole; `null` when there is nothing to divide by. */
export function percentOf(part: number, whole: number): number | null {
  return whole > 0 ? Math.round((part / whole) * 100) : null;
}

export type BenchmarkVerdict = 'above' | 'similar' | 'below';

/** At least 10% above the median is "above", at least 10% below is "below", anything between (or both zero) is "similar". */
export function benchmarkVerdict(mine: number, median: number): BenchmarkVerdict {
  if (median === 0) return mine > 0 ? 'above' : 'similar';
  if (mine * 10 >= median * 11) return 'above';
  if (mine * 10 <= median * 9) return 'below';
  return 'similar';
}

/** The largest value of one counter in a series, for scaling a bar chart. */
export function trendMax(series: ReadonlyArray<Partial<ListingCounters>>, key: keyof ListingCounters): number {
  let max = 0;
  for (const s of series) max = Math.max(max, s[key] ?? 0);
  return max;
}
