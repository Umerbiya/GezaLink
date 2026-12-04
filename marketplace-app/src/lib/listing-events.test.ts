import { beforeEach, describe, expect, it, jest } from '@jest/globals';

import { flushListingEvents, trackImpression, trackView } from '@/lib/listing-events';

const mockSent: unknown[][] = [];
let mockToken: string | null = 'token';

jest.mock('@/services/api/contact-repo', () => ({
  sendListingEvents: async (events: unknown[]) => {
    mockSent.push(events);
    return events.length;
  },
}));
jest.mock('@/lib/auth-client', () => ({ getBearerToken: async () => mockToken }));
jest.mock('@/lib/device-id', () => ({ getDeviceId: async () => '11111111-1111-4111-8111-111111111111' }));

const settle = () => new Promise((r) => setTimeout(r, 10));

describe('listing events (S5.4)', () => {
  beforeEach(() => {
    mockSent.length = 0;
    mockToken = 'token';
  });

  it('sends a batch with the device as the session, counts a listing once per run, and remembers a boost source for the view', async () => {
    trackImpression('a0000000-0000-4000-8000-000000000001', 'featured');
    trackImpression('a0000000-0000-4000-8000-000000000001', 'featured'); // the same card again: not a second impression
    trackImpression('a0000000-0000-4000-8000-000000000002');
    trackView('a0000000-0000-4000-8000-000000000001');
    await settle();
    flushListingEvents();
    await settle();
    expect(mockSent).toHaveLength(1);
    expect(mockSent[0]).toEqual([
      { listing_id: 'a0000000-0000-4000-8000-000000000001', kind: 'impression', source: 'featured', session_id: '11111111-1111-4111-8111-111111111111' },
      { listing_id: 'a0000000-0000-4000-8000-000000000002', kind: 'impression', source: 'organic', session_id: '11111111-1111-4111-8111-111111111111' },
      { listing_id: 'a0000000-0000-4000-8000-000000000001', kind: 'view', source: 'featured', session_id: '11111111-1111-4111-8111-111111111111' },
    ]);
  });

  it('a guest sends nothing (the endpoint is for signed-in members) and nothing throws', async () => {
    mockToken = null;
    trackView('a0000000-0000-4000-8000-000000000003');
    await settle();
    flushListingEvents();
    await settle();
    expect(mockSent).toEqual([]);
  });
});
