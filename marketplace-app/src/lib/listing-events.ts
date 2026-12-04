import { getDeviceId } from '@/lib/device-id';
import { getBearerToken } from '@/lib/auth-client';
import { LISTING_EVENT_LIMITS, type ListingEventSource } from '@/lib/contact';
import { sendListingEvents, type ListingEventInput } from '@/services/api/contact-repo';

/**
 * The app's side of the lister analytics (S5.4, spec `engagement.md` §6). A card that stays on screen is an impression and an opened
 * listing is a view; both are queued and sent in batches (every five seconds, or at once at 50) to `POST /v1/listing-events`, which is for
 * signed-in members only (a guest's events are dropped here, not sent). The server drops the lister's own events, hidden listings and a
 * source the listing does not have. `session_id` is the install's random device id, so a listing opened five times counts as one view.
 * Analytics must never break a screen: every failure is swallowed.
 */

/** How long a card must stay on screen to count as seen (a fast scroll past it is not an impression). */
export const IMPRESSION_DWELL_MS = 800;

let queue: ListingEventInput[] = [];
let timer: ReturnType<typeof setTimeout> | null = null;
const seenImpressions = new Set<string>();
const sources = new Map<string, ListingEventSource>();

async function flush(): Promise<void> {
  if (timer) {
    clearTimeout(timer);
    timer = null;
  }
  if (queue.length === 0) return;
  const batch = queue.slice(0, LISTING_EVENT_LIMITS.maxBatch);
  queue = queue.slice(batch.length);
  try {
    if (!(await getBearerToken())) return; // a guest: nothing to send
    await sendListingEvents(batch);
  } catch {
    /* an impression lost is not worth a retry */
  }
  if (queue.length > 0) schedule();
}

function schedule(): void {
  if (!timer) timer = setTimeout(() => void flush(), LISTING_EVENT_LIMITS.flushIntervalMs);
}

async function push(e: Omit<ListingEventInput, 'session_id'>): Promise<void> {
  queue.push({ ...e, session_id: await getDeviceId() });
  if (queue.length >= LISTING_EVENT_LIMITS.maxBatch) void flush();
  else schedule();
}

/** A card was shown. Once per listing per app run; a boosted card remembers its source for the detail view that may follow. */
export function trackImpression(listingId: string, source: ListingEventSource = 'organic'): void {
  if (seenImpressions.has(listingId)) return;
  seenImpressions.add(listingId);
  if (source !== 'organic') sources.set(listingId, source);
  void push({ listing_id: listingId, kind: 'impression', source });
}

/** The listing screen opened. The source is the one the card was shown under in this run, if any. */
export function trackView(listingId: string): void {
  void push({ listing_id: listingId, kind: 'view', source: sources.get(listingId) ?? 'organic' });
}

/** Sends what is queued now (the app is going to the background). */
export function flushListingEvents(): void {
  void flush();
}
