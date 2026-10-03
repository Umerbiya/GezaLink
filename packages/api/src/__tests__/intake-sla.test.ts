/**
 * The derived intake SLA (Phase 2.4), replacing `call-center-sla.test.ts`'s
 * mechanisms 2, 3 and 5.
 *
 * This file exists because the SLA is now **derived at read time** rather than
 * stored. `workflow_diagnosis.md` §4 removed `Lead.sla_due_at` /
 * `sla_breached` / `escalated_at` and `cron/sla-breach.ts` on the grounds that
 * "a cron writing a boolean is a second source of truth" — which means the
 * correctness of every "overdue" badge in the product now rests on one pure
 * function, and on nothing else. There is no row to inspect afterwards and no
 * cron log to compare against.
 *
 * So the boundaries are asserted exactly, with an injected clock. A test that
 * slept would be asserting the machine's timer, not the rule.
 *
 * `call-center-sla.ts` is NOT deleted by this phase: `offers.ts`,
 * `reports.ts`, `advisor-dashboard.ts`, `advisor-availability.ts` and the five
 * `call-center-*.ts` modules still import its other four mechanisms, and
 * `call-center-sla.test.ts` still covers them. Stage 3.2 removes the module
 * with its last caller.
 */

import { describe, it, expect } from 'vitest';

import {
  DEFAULT_INTAKE_SLA_MINUTES,
  INQUIRY_EXPIRY_WARNING_MINUTES,
  INTAKE_SLA_WARNING_FRACTION,
  getIntakeSlaState,
} from '../domain/intake-queues';

const NOW = new Date('2026-10-03T12:00:00.000Z');
const minutesBefore = (n: number) => new Date(NOW.getTime() - n * 60_000);
const minutesAfter = (n: number) => new Date(NOW.getTime() + n * 60_000);

describe('constants carried over from call-center-sla.ts', () => {
  it('keeps the attempt expiry warning at 30 minutes', () => {
    // ATTEMPT_EXPIRY_WARNING_MINUTES. It was declared three separate times
    // before call-center-sla.ts collected it; changing it here changes what
    // every agent sees, so it is pinned.
    expect(INQUIRY_EXPIRY_WARNING_MINUTES).toBe(30);
  });

  it('defaults the requirement SLA to REQUEST_AGING_HOURS (24h)', () => {
    // The find-me aging threshold this replaces. At the default, nothing an
    // operator sees changes — which is the whole claim the migration makes.
    expect(DEFAULT_INTAKE_SLA_MINUTES).toBe(24 * 60);
  });
});

// ---------------------------------------------------------------------------
// Inquiries: judged against their TTL
// ---------------------------------------------------------------------------

describe('getIntakeSlaState — an inquiry with a TTL', () => {
  const row = (expiresInMinutes: number) => ({
    kind: 'inquiry' as const,
    createdAt: minutesBefore(10),
    expiresAt: minutesAfter(expiresInMinutes),
  });

  it('is normal while the window is wide open', () => {
    expect(getIntakeSlaState(row(120), { now: NOW })).toBe('normal');
  });

  it('warns at exactly the threshold, not one minute later', () => {
    expect(getIntakeSlaState(row(INQUIRY_EXPIRY_WARNING_MINUTES + 1), { now: NOW })).toBe('normal');
    expect(getIntakeSlaState(row(INQUIRY_EXPIRY_WARNING_MINUTES), { now: NOW })).toBe('warning');
  });

  it('breaches the moment the window closes', () => {
    // `attemptSlaState` had no breached state at all: it assumed the expiry
    // cron had always already swept. That assumption is exactly what hides a
    // stalled cron — an inquiry nobody can act on, shown as merely "warning"
    // forever. Here the state exists.
    expect(getIntakeSlaState(row(1), { now: NOW })).toBe('warning');
    expect(getIntakeSlaState(row(0), { now: NOW })).toBe('breached');
    expect(getIntakeSlaState(row(-60), { now: NOW })).toBe('breached');
  });
});

describe('getIntakeSlaState — an inquiry with no TTL', () => {
  it('ages like a requirement', () => {
    // A hand-logged phone call / walk-in has no `expires_at`: nothing expires a
    // conversation someone had. It falls through to the age rule rather than
    // reading as permanently normal.
    const fresh = { kind: 'inquiry' as const, createdAt: minutesBefore(5), expiresAt: null };
    const old = { kind: 'inquiry' as const, createdAt: minutesBefore(2000), expiresAt: null };
    expect(getIntakeSlaState(fresh, { now: NOW })).toBe('normal');
    expect(getIntakeSlaState(old, { now: NOW })).toBe('breached');
  });
});

// ---------------------------------------------------------------------------
// Requirements: judged on age against the configured window
// ---------------------------------------------------------------------------

describe('getIntakeSlaState — a requirement', () => {
  const row = (ageMinutes: number) => ({ kind: 'requirement' as const, createdAt: minutesBefore(ageMinutes) });

  it('walks normal -> warning -> breached across the configured window', () => {
    const slaMinutes = 60;
    const warnAt = slaMinutes * INTAKE_SLA_WARNING_FRACTION; // 45
    expect(getIntakeSlaState(row(warnAt - 1), { slaMinutes, now: NOW })).toBe('normal');
    expect(getIntakeSlaState(row(warnAt), { slaMinutes, now: NOW })).toBe('warning');
    expect(getIntakeSlaState(row(slaMinutes - 1), { slaMinutes, now: NOW })).toBe('warning');
    expect(getIntakeSlaState(row(slaMinutes), { slaMinutes, now: NOW })).toBe('breached');
  });

  it('uses the default window when none is configured', () => {
    expect(getIntakeSlaState(row(DEFAULT_INTAKE_SLA_MINUTES), { now: NOW })).toBe('breached');
    expect(getIntakeSlaState(row(DEFAULT_INTAKE_SLA_MINUTES - 1), { now: NOW })).toBe('warning');
  });

  it('treats a zero or negative configured window as unset, not as instantly breached', () => {
    // `intake_sla_minutes` is NOT NULL with a sane default, but a settings form
    // that posted 0 would otherwise mark every row in the product breached the
    // second it was saved — a config typo becoming a product-wide alarm.
    const fresh = row(1);
    expect(getIntakeSlaState(fresh, { slaMinutes: 0, now: NOW })).toBe('normal');
    expect(getIntakeSlaState(fresh, { slaMinutes: -5, now: NOW })).toBe('normal');
  });

  it('is normal for a requirement created in the future (clock skew)', () => {
    const skewed = { kind: 'requirement' as const, createdAt: minutesAfter(5) };
    expect(getIntakeSlaState(skewed, { now: NOW })).toBe('normal');
  });
});
