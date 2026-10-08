import { describe, expect, it } from '@jest/globals';

import {
  appointmentStageIndex,
  appointmentStageOrder,
  cancelReasonKey,
  isCancelledStage,
  toAppointmentBucket,
  toAppointmentRawStatus,
} from '@/lib/appointment-state';
import { messages } from '@/i18n/messages';

describe('toAppointmentRawStatus', () => {
  it('takes status_v2 as is', () => {
    for (const s of ['requested', 'confirmed', 'in_progress', 'completed', 'cancelled', 'no_show'] as const) {
      expect(toAppointmentRawStatus(s, 'whatever')).toBe(s);
    }
  });

  it('prefers status_v2 over the legacy string', () => {
    expect(toAppointmentRawStatus('completed', 'scheduled')).toBe('completed');
  });

  it('folds the legacy stages that collapsed when a row has no status_v2', () => {
    expect(toAppointmentRawStatus(null, 'dispatched')).toBe('confirmed');
    expect(toAppointmentRawStatus(undefined, 'scheduled')).toBe('confirmed');
    expect(toAppointmentRawStatus(null, 'bypassed')).toBe('cancelled');
    expect(toAppointmentRawStatus(null, 'in_progress')).toBe('in_progress');
  });

  it('reads an unknown value as the least committal state', () => {
    expect(toAppointmentRawStatus('teleported', 'x')).toBe('requested');
  });
});

describe('toAppointmentBucket', () => {
  it('keeps live visits upcoming and ends the rest', () => {
    expect(toAppointmentBucket('requested')).toBe('upcoming');
    expect(toAppointmentBucket('confirmed')).toBe('upcoming');
    expect(toAppointmentBucket('in_progress')).toBe('upcoming');
    expect(toAppointmentBucket('completed')).toBe('completed');
    expect(toAppointmentBucket('cancelled')).toBe('cancelled');
    // A visit the customer missed did not happen: it belongs with the cancelled ones.
    expect(toAppointmentBucket('no_show')).toBe('cancelled');
  });
});

describe('isCancelledStage', () => {
  it('is true for cancelled and missed visits only', () => {
    expect(isCancelledStage('cancelled')).toBe(true);
    expect(isCancelledStage('no_show')).toBe(true);
    expect(isCancelledStage('completed')).toBe(false);
    expect(isCancelledStage('requested')).toBe(false);
  });
});

describe('the stepper', () => {
  it('has three milestones — the old dispatched / scheduled stages are gone', () => {
    expect(appointmentStageOrder).toEqual(['requested', 'confirmed', 'completed']);
  });

  it('lights the confirmed milestone while the visit is in progress', () => {
    expect(appointmentStageIndex('in_progress')).toBe(appointmentStageIndex('confirmed'));
    expect(appointmentStageIndex('requested')).toBe(0);
    expect(appointmentStageIndex('completed')).toBe(2);
  });

  it('keeps cancelled and missed visits off the stepper', () => {
    expect(appointmentStageIndex('cancelled')).toBe(-1);
    expect(appointmentStageIndex('no_show')).toBe(-1);
  });
});

describe('cancelReasonKey', () => {
  it('explains the reasons a customer needs to know, each with copy in both languages', () => {
    for (const reason of [
      'customer_cancelled',
      'owner_cancelled',
      'executor_unavailable',
      'listing_unavailable',
      'requirement_closed',
    ] as const) {
      const key = cancelReasonKey(reason);
      expect(key).toBe(`appointments.cancelReason.${reason}`);
      expect(messages.en[key!]).toBeTruthy();
      expect(messages.am[key!]).toBeTruthy();
    }
  });

  it('says nothing special for an internal bypass or a missing reason', () => {
    expect(cancelReasonKey('bypassed')).toBeNull();
    expect(cancelReasonKey(null)).toBeNull();
  });
});
