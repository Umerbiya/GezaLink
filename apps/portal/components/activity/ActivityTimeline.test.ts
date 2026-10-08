import { describe, expect, it } from 'vitest';
import { buildTimeline } from './timeline';

describe('buildTimeline', () => {
  it('interleaves activities, inquiries and follow-ups newest first', () => {
    const t = buildTimeline({
      activities: [{ id: 'a1', type: 'call', direction: 'inbound', disposition: 'connected', body: 'x', actorName: 'Sara', at: '2026-10-02T10:00:00Z' }],
      inquiries: [{ id: 'i1', channel: 'find_me', listingTitle: null, message: null, outcome: 'linked', at: '2026-10-01T10:00:00Z' }],
      followUps: [{ id: 'f1', reason: 'missed_call', status: 'scheduled', dueAt: '2026-10-03T10:00:00Z', notes: null, assignedTo: null }],
    });
    expect(t.map((e) => e.id)).toEqual(['f:f1', 'a:a1', 'i:i1']);
    expect(t[1].title).toBe('Inbound call · connected');
    expect(t[2].title).toBe('Find me · linked to a customer');
  });

  it('files an unknown activity type as a note instead of dropping it', () => {
    const t = buildTimeline({ activities: [{ id: 'a', type: 'weird', direction: null, disposition: null, body: null, actorName: null, at: new Date() }] });
    expect(t[0].kind).toBe('note');
  });
});
