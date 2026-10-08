import type { Customer360, Customer360Requirement } from '@Gezalink/api/domain/customers';
import { buildTimeline, type TimelineEntry } from '@/components/activity/timeline';
import { formatEtb, labelFor, PROPERTY_TYPE_OPTIONS, PURPOSE_OPTIONS } from '@/components/intake/intake-meta';

/**
 * Vocabulary and pure helpers for the Customer 360 (stage-3.md Phase 3.4).
 * No React, so the shape of the page — which requirements are "active" and
 * which are "history", what the interleaved timeline holds — is testable.
 */

export const CUSTOMER_STATUS_LABEL: Record<string, string> = {
  active: 'Active',
  inactive: 'Inactive',
  blocked: 'Blocked',
};

export const CUSTOMER_STATUS_VARIANT: Record<string, 'default' | 'secondary' | 'destructive'> = {
  active: 'default',
  inactive: 'secondary',
  blocked: 'destructive',
};

export const SHORTLIST_SOURCE_LABEL: Record<string, string> = {
  inquiry: 'From an inquiry',
  advisor_match: 'Matched by advisor',
  showing: 'From a showing',
  offer: 'From an offer',
};

export const SHORTLIST_STATUS_LABEL: Record<string, string> = {
  suggested: 'Suggested',
  interested: 'Interested',
  rejected: 'Rejected',
  unavailable: 'Unavailable',
};

export const CLOSE_REASON_LABEL: Record<string, string> = {
  found_elsewhere: 'Found a place elsewhere',
  budget_mismatch: 'Budget mismatch',
  no_longer_looking: 'No longer looking',
  could_not_contact: 'Could not be contacted',
  customer_cancelled: 'Cancelled by the customer',
  merged: 'Merged into another requirement',
  other: 'Other',
};

/** "2BR rent · Bole · up to 25,000 ETB" for a 360 requirement card. */
export function customerRequirementSummary(r: Pick<Customer360Requirement, 'purpose' | 'property_types' | 'primary_sub_city' | 'budget_max' | 'bedrooms_min'>): string {
  const head = [
    r.bedrooms_min ? `${r.bedrooms_min}BR` : null,
    r.property_types.length ? r.property_types.map((t) => labelFor(PROPERTY_TYPE_OPTIONS, t).toLowerCase()).join('/') : null,
    r.purpose ? labelFor(PURPOSE_OPTIONS, r.purpose).toLowerCase() : null,
  ].filter(Boolean).join(' ');
  const parts = [head || null, r.primary_sub_city, r.budget_max ? `up to ${formatEtb(r.budget_max)}` : null].filter(Boolean);
  return parts.length ? parts.join(' · ') : 'No criteria yet';
}

/** `live` requirements first (most recently active), then history newest first. */
export function splitRequirements(c: Pick<Customer360, 'requirements'>): { active: Customer360Requirement[]; history: Customer360Requirement[] } {
  const byActivity = (a: Customer360Requirement, b: Customer360Requirement) =>
    new Date(b.last_activity_at).getTime() - new Date(a.last_activity_at).getTime();
  return {
    active: c.requirements.filter((r) => r.live).sort(byActivity),
    history: c.requirements.filter((r) => !r.live).sort(byActivity),
  };
}

/** Shortlist rows across every requirement, flattened, so "what has this person looked at" is one list. */
export function propertyInteractions(c: Pick<Customer360, 'requirements'>) {
  return c.requirements.flatMap((r) =>
    r.shortlist.map((s) => ({ ...s, requirementId: r.id, requirementLive: r.live })),
  );
}

/** Activity + inquiries + follow-ups, interleaved newest first. */
export function customerTimeline(c: Pick<Customer360, 'activities' | 'inquiries' | 'follow_ups'>): TimelineEntry[] {
  return buildTimeline({
    activities: c.activities.map((a) => ({
      id: a.id, type: a.type, direction: a.direction, disposition: a.disposition,
      body: a.body, actorName: a.actor_name, at: a.created_at,
    })),
    inquiries: c.inquiries.map((i) => ({
      id: i.id, channel: i.channel, listingTitle: i.listing?.title ?? null,
      message: i.message ?? i.outcome_note, outcome: i.outcome, at: i.created_at,
    })),
    followUps: c.follow_ups.map((f) => ({
      id: f.id, reason: f.reason, status: f.status, dueAt: f.due_at, notes: f.notes, assignedTo: f.assigned_to?.full_name ?? null,
    })),
  });
}

/** What a merge carries over, in the counts the dialog lists. */
export function mergeCounts(c: Pick<Customer360, 'contacts' | 'requirements' | 'inquiries' | 'activities' | 'follow_ups'>) {
  return {
    contacts: c.contacts.length,
    requirements: c.requirements.length,
    offers: c.requirements.reduce((n, r) => n + r.offers.length, 0),
    showings: c.requirements.reduce((n, r) => n + r.showings.length, 0),
    inquiries: c.inquiries.length,
    activities: c.activities.length,
    followUps: c.follow_ups.length,
  };
}
