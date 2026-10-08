import { beforeEach, describe, expect, it, jest } from '@jest/globals';
import { fetchServerAppointments } from '@/services/api/appointments-repo';
import { serverCancelShowing } from '@/services/api/showings-repo';

type Reply = { data: unknown; error: { message: string } | null };
const mockCall = jest.fn<(name: string, args?: unknown) => Promise<Reply>>();
jest.mock('@/lib/api', () => ({ apiClient: { call: (name: string, args?: unknown) => mockCall(name, args) } }));


beforeEach(() => {
  mockCall.mockReset();
});

const row = {
  server_id: 's1',
  status: 'scheduled',
  status_v2: 'confirmed',
  cancel_reason: null,
  client_confirmed: false,
  owner_confirmed: true,
  scheduled_at: '2026-10-10T07:00:00Z',
  listing_id: 'l1',
  listing_title: 'Bole 2BR',
  subcity: 'Bole',
  city: 'Addis Ababa',
  price: '50000',
  purpose: 'rent',
  cover_image: null,
  advisor: { name: 'Selam T.', phone: '+251911000000' },
  executor_name: 'Dawit K.',
};

describe('fetchServerAppointments', () => {
  it('reads status_v2, the cancel reason, the advisor and who shows the property', async () => {
    mockCall.mockResolvedValue({ data: [row, { ...row, server_id: 's2', status_v2: 'cancelled', cancel_reason: 'owner_cancelled', advisor: null, executor_name: null }], error: null });
    const [a, b] = await fetchServerAppointments();
    expect(a).toMatchObject({
      serverId: 's1',
      statusV2: 'confirmed',
      cancelReason: null,
      advisor: { name: 'Selam T.', phone: '+251911000000' },
      executorName: 'Dawit K.',
      price: 50000,
    });
    expect(b).toMatchObject({ statusV2: 'cancelled', cancelReason: 'owner_cancelled', advisor: null, executorName: null });
  });

  it('keeps the legacy status as a fallback for a row with no status_v2', async () => {
    mockCall.mockResolvedValue({ data: [{ ...row, status_v2: undefined }], error: null });
    const [a] = await fetchServerAppointments();
    expect(a.statusV2).toBeNull();
    expect(a.status).toBe('scheduled');
  });
});

describe('serverCancelShowing', () => {
  it('surfaces showing_not_cancellable so the screen can explain it', async () => {
    mockCall.mockResolvedValue({ data: null, error: { message: 'showing_not_cancellable' } });
    await expect(serverCancelShowing('s1')).rejects.toEqual({ message: 'showing_not_cancellable' });
    expect(mockCall).toHaveBeenCalledWith('cancel_showing', { p_showing_id: 's1' });
  });
});
