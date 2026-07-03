import { describe, expect, it } from '@jest/globals';
import { getApplicationStatusMeta } from '@/lib/application-status';
import type { Application, ShowingRequest } from '@/types/application';

const base: Application = {
  id: '1',
  listingId: 'l',
  listingTitle: 't',
  listingImage: 'i',
  subcity: 'Bole',
  city: 'Addis Ababa',
  price: 1000,
  priceUnit: 'month',
  submittedAt: Date.now(),
  allowDirectCall: false,
  contactUnlocked: true,
  status: 'pending',
};

const showing = (over: Partial<ShowingRequest>): ShowingRequest => ({
  id: 's',
  requestedAt: Date.now(),
  preferredDate: '2026-07-05',
  clientConfirmed: false,
  ownerConfirmed: false,
  status: 'requested',
  ...over,
});

describe('getApplicationStatusMeta', () => {
  it('pending review by default', () =>
    expect(getApplicationStatusMeta(base)).toEqual({ label: 'Pending review', tone: 'neutral' }));

  it('rejected → danger', () =>
    expect(getApplicationStatusMeta({ ...base, status: 'rejected' }).tone).toBe('danger'));

  it('showing requested', () =>
    expect(getApplicationStatusMeta({ ...base, showing: showing({}) }).label).toBe('Showing requested'));

  it('client-confirmed but not owner → awaiting agent', () =>
    expect(getApplicationStatusMeta({ ...base, showing: showing({ clientConfirmed: true }) }).label).toBe(
      'Awaiting agent',
    ));

  it('both confirmed → confirmed', () =>
    expect(
      getApplicationStatusMeta({ ...base, showing: showing({ clientConfirmed: true, ownerConfirmed: true }) })
        .label,
    ).toBe('Showing confirmed'));
});
