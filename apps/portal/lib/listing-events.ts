'use client';

import { recordListingEvents } from '@Gezalink/api/public/listing-events';
import { LISTING_EVENT_LIMITS, type ClientListingEventKind, type ListingEventSource } from '@Gezalink/core-sdk/contact';

/**
 * The browser side of the lister analytics (S5.4, spec `engagement.md` §6). A card that scrolls into view is an impression and an opened
 * detail page is a view; both are queued here and sent in batches (every five seconds, or at once at 50) through the `recordListingEvents`
 * Server Action, which a guest may call. The server drops the lister's own events, hidden listings and a source the listing does not have.
 *
 * Nothing here identifies a person: `session_id` is a random id kept in the tab's session storage so a page opened five times counts as
 * one view, and an impression is counted once per listing per page load. Analytics must never break the page, so every failure is dropped.
 */

interface QueuedEvent {
  listing_id: string;
  kind: ClientListingEventKind;
  source: ListingEventSource;
  session_id?: string;
}

const SESSION_KEY = 'gz_sid';
const SOURCE_PREFIX = 'gz_src:';

let queue: QueuedEvent[] = [];
let timer: ReturnType<typeof setTimeout> | null = null;
const seenImpressions = new Set<string>();
let memorySession: string | null = null;

function newId(): string {
  if (typeof crypto !== 'undefined' && 'randomUUID' in crypto) return crypto.randomUUID();
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = Math.floor(Math.random() * 16);
    return (c === 'x' ? r : (r & 0x3) | 0x8).toString(16);
  });
}

/** One random id per browser tab session; a blocked storage falls back to one per page load. */
export function sessionId(): string {
  try {
    const stored = window.sessionStorage.getItem(SESSION_KEY);
    if (stored) return stored;
    const id = newId();
    window.sessionStorage.setItem(SESSION_KEY, id);
    return id;
  } catch {
    memorySession ??= newId();
    return memorySession;
  }
}

function flush(): void {
  if (timer) {
    clearTimeout(timer);
    timer = null;
  }
  if (queue.length === 0) return;
  const batch = queue.slice(0, LISTING_EVENT_LIMITS.maxBatch);
  queue = queue.slice(batch.length);
  void recordListingEvents(batch).catch(() => {});
  if (queue.length > 0) schedule();
}

function schedule(): void {
  if (!timer) timer = setTimeout(flush, LISTING_EVENT_LIMITS.flushIntervalMs);
}

function push(e: QueuedEvent): void {
  queue.push({ ...e, session_id: sessionId() });
  if (queue.length >= LISTING_EVENT_LIMITS.maxBatch) flush();
  else schedule();
}

/** A card was shown. Once per listing per page load. A boosted card remembers its source for the detail view that may follow. */
export function trackImpression(listingId: string, source: ListingEventSource = 'organic'): void {
  if (seenImpressions.has(listingId)) return;
  seenImpressions.add(listingId);
  if (source !== 'organic') {
    try {
      window.sessionStorage.setItem(SOURCE_PREFIX + listingId, source);
    } catch {
      /* the view counts as organic */
    }
  }
  push({ listing_id: listingId, kind: 'impression', source });
}

/** The detail page was opened. The source is the one the card was shown under in this tab, if any. */
export function trackView(listingId: string): void {
  let source: ListingEventSource = 'organic';
  try {
    const remembered = window.sessionStorage.getItem(SOURCE_PREFIX + listingId);
    if (remembered === 'premium' || remembered === 'featured') source = remembered;
  } catch {
    /* organic */
  }
  push({ listing_id: listingId, kind: 'view', source });
}

/** Sends what is queued now (the page is going away). A Server Action started during unload may be cut; the loss is a few impressions. */
export function flushListingEvents(): void {
  flush();
}
