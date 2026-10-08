import { describe, expect, it } from 'vitest';
import { customerRequirementSummary, splitRequirements, mergeCounts } from './customer-meta';

const req = (id: string, live: boolean, at: string) =>
  ({ id, live, last_activity_at: new Date(at), shortlist: [], showings: [], offers: [] }) as never;

describe('customer-meta', () => {
  it('summarises a requirement in one line', () => {
    expect(customerRequirementSummary({ purpose: 'rent', property_types: ['apartment'], primary_sub_city: 'Bole', budget_max: '25000', bedrooms_min: 2 }))
      .toBe('2BR apartment rent · Bole · up to 25,000 ETB');
    expect(customerRequirementSummary({ purpose: null, property_types: [], primary_sub_city: null, budget_max: null, bedrooms_min: null }))
      .toBe('No criteria yet');
  });

  it('splits live requirements from history, most recent first', () => {
    const { active, history } = splitRequirements({
      requirements: [req('old', true, '2026-01-01'), req('new', true, '2026-02-01'), req('done', false, '2026-03-01')],
    });
    expect(active.map((r) => r.id)).toEqual(['new', 'old']);
    expect(history.map((r) => r.id)).toEqual(['done']);
  });

  it('counts what a merge moves', () => {
    const c = {
      contacts: [1, 2], inquiries: [1], activities: [], follow_ups: [],
      requirements: [{ offers: [1, 2], showings: [1] }, { offers: [], showings: [] }],
    } as never;
    expect(mergeCounts(c)).toMatchObject({ contacts: 2, requirements: 2, offers: 2, showings: 1, inquiries: 1 });
  });
});
