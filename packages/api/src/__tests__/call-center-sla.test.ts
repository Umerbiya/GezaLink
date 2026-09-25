import { describe, it, expect } from 'vitest';

// One SLA vocabulary (Phase 5 of docs/callcenter/sep_25_implementationplan.md
// §5 Phase 5, §2.7). Pins the boundary behaviour of each per-kind state
// function against the exact thresholds the module replaces, and pins that
// mechanism 5 (Lead) is read-only: it never flips to `breached` off anything
// but the cron-written `sla_breached` flag or a passed `sla_due_at`.

import {
  ATTEMPT_EXPIRY_WARNING_MINUTES,
  REQUEST_AGING_HOURS,
  OFFER_WARNING_HOURS,
  OFFER_BREACH_HOURS,
  CALLBACK_WARNING_MINUTES,
  LEAD_WARNING_MINUTES,
  attemptSlaState,
  requestSlaState,
  offerSlaStateFromBucket,
  listerChaseSlaState,
  callbackSlaState,
  leadSlaState,
} from '../call-center-sla';

const NOW = new Date('2026-09-25T12:00:00.000Z');
const minutes = (n: number) => n * 60_000;
const hours = (n: number) => n * 60 * 60_000;

describe('attemptSlaState', () => {
  it('is normal well before expiry', () => {
    const expiresAt = new Date(NOW.getTime() + minutes(ATTEMPT_EXPIRY_WARNING_MINUTES + 1));
    expect(attemptSlaState(expiresAt, NOW)).toBe('normal');
  });

  it('is warning at and past the expiry-warning window', () => {
    const atThreshold = new Date(NOW.getTime() + minutes(ATTEMPT_EXPIRY_WARNING_MINUTES));
    expect(attemptSlaState(atThreshold, NOW)).toBe('warning');
    const pastExpiry = new Date(NOW.getTime() - minutes(1));
    expect(attemptSlaState(pastExpiry, NOW)).toBe('warning');
  });
});

describe('requestSlaState', () => {
  it('is normal for a fresh brief', () => {
    const createdAt = new Date(NOW.getTime() - hours(REQUEST_AGING_HOURS - 1));
    expect(requestSlaState(createdAt, NOW)).toBe('normal');
  });

  it('is warning once it has aged past the threshold, with no further breached state', () => {
    const createdAt = new Date(NOW.getTime() - hours(REQUEST_AGING_HOURS));
    expect(requestSlaState(createdAt, NOW)).toBe('warning');
    const ancient = new Date(NOW.getTime() - hours(REQUEST_AGING_HOURS * 10));
    expect(requestSlaState(ancient, NOW)).toBe('warning');
  });
});

describe('offerSlaStateFromBucket', () => {
  it('maps the four-value offer bucket onto the three-value vocabulary', () => {
    expect(offerSlaStateFromBucket('breached')).toBe('breached');
    expect(offerSlaStateFromBucket('overdue')).toBe('warning');
    expect(offerSlaStateFromBucket('fresh')).toBe('normal');
    expect(offerSlaStateFromBucket('buyer_turn')).toBe('normal');
  });
});

describe('listerChaseSlaState', () => {
  it('is breached once sla_due_at has passed, regardless of attempt count', () => {
    const dueAt = new Date(NOW.getTime() - minutes(1));
    expect(listerChaseSlaState(dueAt, 0, NOW)).toBe('breached');
    expect(listerChaseSlaState(dueAt, 2, NOW)).toBe('breached');
  });

  it('is warning once chased but not yet overdue, else normal', () => {
    const dueAt = new Date(NOW.getTime() + hours(1));
    expect(listerChaseSlaState(dueAt, 1, NOW)).toBe('warning');
    expect(listerChaseSlaState(dueAt, 0, NOW)).toBe('normal');
  });
});

describe('callbackSlaState', () => {
  it('is breached once due_at has passed', () => {
    expect(callbackSlaState(new Date(NOW.getTime() - minutes(1)), NOW)).toBe('breached');
  });

  it('is warning inside the warning window, normal further out', () => {
    const soon = new Date(NOW.getTime() + minutes(CALLBACK_WARNING_MINUTES));
    expect(callbackSlaState(soon, NOW)).toBe('warning');
    const later = new Date(NOW.getTime() + minutes(CALLBACK_WARNING_MINUTES + 1));
    expect(callbackSlaState(later, NOW)).toBe('normal');
  });
});

describe('leadSlaState — read-only mechanism 5', () => {
  it('is breached purely off the cron-written flag, even with a future due date', () => {
    const dueAt = new Date(NOW.getTime() + hours(5));
    expect(leadSlaState({ sla_due_at: dueAt, sla_breached: true }, NOW)).toBe('breached');
  });

  it('is normal with no sla_due_at rather than breached-by-absence', () => {
    expect(leadSlaState({ sla_due_at: null, sla_breached: false }, NOW)).toBe('normal');
  });

  it('is breached once the due date itself has passed, even if the cron has not swept it yet', () => {
    const dueAt = new Date(NOW.getTime() - minutes(1));
    expect(leadSlaState({ sla_due_at: dueAt, sla_breached: false }, NOW)).toBe('breached');
  });

  it('is warning inside the lead warning window, normal further out', () => {
    const soon = new Date(NOW.getTime() + minutes(LEAD_WARNING_MINUTES));
    expect(leadSlaState({ sla_due_at: soon, sla_breached: false }, NOW)).toBe('warning');
    const later = new Date(NOW.getTime() + minutes(LEAD_WARNING_MINUTES + 1));
    expect(leadSlaState({ sla_due_at: later, sla_breached: false }, NOW)).toBe('normal');
  });
});

describe('threshold sanity', () => {
  it('OFFER_WARNING_HOURS is strictly inside OFFER_BREACH_HOURS', () => {
    expect(OFFER_WARNING_HOURS).toBeLessThan(OFFER_BREACH_HOURS);
  });
});
