import { describe, it, expect } from 'vitest';

import { applyInboxFilters, type IntakeInboxRow } from '../domain/intake-queues';

/**
 * The derived-state filters behind the dashboard tiles (stage-3.md Phase 3.2).
 * Pure, so the combinations are asserted without a database; the database half —
 * that the rows come from the scoped query — is `intake-workspace.db.test.ts`.
 */

function row(over: Partial<IntakeInboxRow> & Pick<IntakeInboxRow, 'id' | 'kind'>): IntakeInboxRow {
  return {
    channel: null,
    status: 'new',
    customerId: null,
    customerName: null,
    contact: null,
    contactMasked: false,
    requirementId: null,
    listing: null,
    cityId: null,
    subCityId: null,
    createdAt: new Date('2026-10-03T08:00:00Z'),
    ageMinutes: 10,
    sla: 'normal',
    awaitingAdvisor: false,
    returning: false,
    href: '/x',
    ...over,
  };
}

const rows: IntakeInboxRow[] = [
  row({ id: 'i1', kind: 'inquiry', status: 'open', channel: 'contact_property', sla: 'breached' }),
  row({ id: 'r-new', kind: 'requirement', status: 'new' }),
  row({ id: 'r-qual', kind: 'requirement', status: 'qualifying', sla: 'warning' }),
  row({ id: 'r-wait', kind: 'requirement', status: 'qualifying', sla: 'breached', awaitingAdvisor: true }),
];

const ids = (rs: IntakeInboxRow[]) => rs.map((r) => r.id);

describe('applyInboxFilters', () => {
  it('no filters keeps every row, in order', () => {
    expect(ids(applyInboxFilters(rows, {}))).toEqual(['i1', 'r-new', 'r-qual', 'r-wait']);
  });

  it('empty arrays mean "no narrowing", never "match nothing"', () => {
    expect(applyInboxFilters(rows, { requirementStatuses: [], sla: [] })).toHaveLength(4);
  });

  it('a requirement status narrows to requirements — an inquiry has no such status', () => {
    expect(ids(applyInboxFilters(rows, { requirementStatuses: ['new'] }))).toEqual(['r-new']);
    expect(ids(applyInboxFilters(rows, { requirementStatuses: ['qualifying'] }))).toEqual(['r-qual', 'r-wait']);
  });

  it('the no-advisor flag selects only the qualified-but-unassigned', () => {
    expect(ids(applyInboxFilters(rows, { awaitingAdvisor: true }))).toEqual(['r-wait']);
  });

  it('the SLA filter spans both kinds', () => {
    expect(ids(applyInboxFilters(rows, { sla: ['breached'] }))).toEqual(['i1', 'r-wait']);
    expect(ids(applyInboxFilters(rows, { sla: ['warning', 'breached'] }))).toEqual(['i1', 'r-qual', 'r-wait']);
  });

  it('filters combine with AND', () => {
    expect(ids(applyInboxFilters(rows, { requirementStatuses: ['qualifying'], sla: ['breached'] }))).toEqual(['r-wait']);
    expect(applyInboxFilters(rows, { requirementStatuses: ['new'], awaitingAdvisor: true })).toEqual([]);
  });
});
