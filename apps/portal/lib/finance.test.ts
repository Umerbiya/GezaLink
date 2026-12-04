/** S4.7: the Finance console's pure vocabulary, held to the service where it restates it. */
import { describe, expect, it } from 'vitest';
import { ORDER_REJECTION_REASONS, PAYMENT_SLA_HOURS, slaState } from '@Gezalink/api/modules/billing';

import {
  NOTE_MAX,
  ORDER_STATUSES,
  ORDER_STATUS_LABEL,
  ORDER_STATUS_TONE,
  REJECT_REASONS,
  SLA_LABEL,
  SLA_TONE,
  addisStart,
  day,
  minus,
  money,
  parseBucket,
  parseOrderStatus,
  parsePage,
  ratePercent,
  rejectProblem,
  revenueRange,
  waitingText,
  when,
} from './finance';

describe('orders', () => {
  it('names every status the database has, with a label and a tone', () => {
    expect([...ORDER_STATUSES].sort()).toEqual(['awaiting_payment', 'cancelled', 'confirmed', 'expired', 'payment_submitted', 'refunded', 'rejected']);
    for (const s of ORDER_STATUSES) {
      expect(ORDER_STATUS_LABEL[s]).toBeTruthy();
      expect(ORDER_STATUS_TONE[s]).toBeTruthy();
    }
  });
  it('reads a status or a page from the URL and falls back safely', () => {
    expect(parseOrderStatus('confirmed')).toBe('confirmed');
    expect(parseOrderStatus(['refunded', 'x'])).toBe('refunded');
    expect(parseOrderStatus('drop table')).toBeUndefined();
    expect(parseOrderStatus(undefined)).toBeUndefined();
    expect(parsePage('3')).toBe(3);
    for (const bad of ['0', '-1', '1.5', 'x', '10001', undefined]) expect(parsePage(bad as never), String(bad)).toBe(1);
  });
});

describe('rejecting a receipt', () => {
  it('offers exactly the reason codes the service accepts', () => {
    expect(REJECT_REASONS.map((r) => r.code)).toEqual([...ORDER_REJECTION_REASONS]);
  });
  it('asks for a note only where one is needed, and never too long', () => {
    expect(rejectProblem('amount_mismatch', '')).toBeNull();
    expect(rejectProblem('unreadable_receipt', 'blurry')).toBeNull();
    expect(rejectProblem('other', '')).toBe('reason_required');
    expect(rejectProblem('other', '   ')).toBe('reason_required');
    expect(rejectProblem('other', 'The transfer is from a closed account')).toBeNull();
    expect(rejectProblem('made_up', 'x')).toBe('reason_required');
    expect(rejectProblem('amount_mismatch', 'x'.repeat(NOTE_MAX + 1))).toBe('reason_required');
  });
});

describe('the clock', () => {
  it('has words and a tone for each SLA state, and the service\'s SLA', () => {
    expect(PAYMENT_SLA_HOURS).toBe(24);
    for (const s of ['ok', 'due_soon', 'late'] as const) {
      expect(SLA_LABEL[s]).toBeTruthy();
      expect(SLA_TONE[s]).toBeTruthy();
    }
    expect(slaState(25 * 60)).toBe('late');
  });
  it('says a wait in words', () => {
    expect(waitingText(0)).toBe('0 min');
    expect(waitingText(5)).toBe('5 min');
    expect(waitingText(60)).toBe('1 h');
    expect(waitingText(130)).toBe('2 h 10 min');
    expect(waitingText(24 * 60)).toBe('1 d');
    expect(waitingText(50 * 60)).toBe('2 d 2 h');
    expect(waitingText(-4)).toBe('0 min');
  });
});

describe('money and dates', () => {
  it('prints money to the cent with separators and never floats', () => {
    expect(money('1150')).toBe('1,150.00');
    expect(money('1234567.5')).toBe('1,234,567.50');
    expect(money('-575')).toBe('-575.00');
    expect(money(null)).toBe('—');
    expect(money('abc')).toBe('abc');
  });
  it('subtracts decimal strings exactly', () => {
    expect(minus('3450.00', '1150.00')).toBe('2,300.00');
    expect(minus('0.30', '0.10')).toBe('0.20');
    expect(minus('1150', '3450')).toBe('-2,300.00');
    expect(minus('0', '0')).toBe('0.00');
  });
  it('prints a rate as a percentage', () => {
    expect(ratePercent('0.1500')).toBe('15%');
    expect(ratePercent('0.0725')).toBe('7.25%');
  });
  it('shows Addis Ababa time and days, whatever the machine\'s zone', () => {
    expect(day('2026-12-04T21:30:00.000Z')).toBe('2026-12-05');
    expect(when('2026-12-04T21:30:00.000Z')).toContain('00:30');
    expect(when(null)).toBe('—');
    expect(day(undefined)).toBe('—');
  });
});

describe('the revenue range', () => {
  it('turns a day into the instant it starts in Addis Ababa, and refuses what is not a day', () => {
    expect(addisStart('2026-12-05')).toBe('2026-12-04T21:00:00.000Z');
    for (const bad of ['', '2026-13-01', '2026-02-30', '12/05/2026', '2026-12-5']) expect(addisStart(bad), bad).toBeNull();
  });
  it('is inclusive of the last day on the page and exclusive in the service', () => {
    const r = revenueRange('2026-12-01', '2026-12-04', new Date('2026-12-10T10:00:00Z'));
    expect(r).toEqual({ from: '2026-11-30T21:00:00.000Z', to: '2026-12-04T21:00:00.000Z', fromDay: '2026-12-01', toDay: '2026-12-04' });
  });
  it('defaults to the last 30 days and ignores junk', () => {
    const now = new Date('2026-12-10T10:00:00Z');
    const r = revenueRange('nope', undefined, now);
    expect(r.toDay).toBe('2026-12-10');
    expect(r.fromDay).toBe('2026-11-11');
    expect(new Date(r.to).getTime() - new Date(r.from).getTime()).toBe(30 * 86_400_000);
  });
  it('reads the grouping from the URL', () => {
    expect(parseBucket('day')).toBe('day');
    expect(parseBucket('all')).toBe('all');
    expect(parseBucket('year')).toBe('month');
    expect(parseBucket(undefined)).toBe('month');
  });
});
