import { describe, expect, it } from 'vitest';
import { REJECTION_REASONS, REVOCATION_REASONS } from '@Gezalink/api/modules/identity';

import {
  DOCUMENT_LABELS,
  VERIFICATION_REJECTION_REASONS,
  VERIFICATION_REVOCATION_REASONS,
  VERIFICATION_TAB_LIST,
  dayFromNow,
  documentLabel,
  endsLabel,
  kindLabel,
  nameMatchMeta,
  parseKind,
  parseVerificationTab,
  reasonLabel,
} from './verifications';

describe('tabs', () => {
  it('are the five queues, Pending first', () => {
    expect(VERIFICATION_TAB_LIST.map((t) => t.key)).toEqual(['pending', 'approved', 'expiring', 'rejected', 'revoked']);
  });
  it('parse the query, falling back to Pending for anything else', () => {
    expect(parseVerificationTab('revoked')).toBe('revoked');
    expect(parseVerificationTab(['expiring', 'pending'])).toBe('expiring');
    for (const bad of [undefined, '', 'all', 'REVOKED', "pending'; DROP TABLE verifications"]) expect(parseVerificationTab(bad)).toBe('pending');
  });
  it('parse the kind filter, and ignore the phone kind (nothing to review)', () => {
    expect(parseKind('identity')).toBe('identity');
    expect(parseKind(['business_license'])).toBe('business_license');
    for (const bad of [undefined, '', 'phone', 'all']) expect(parseKind(bad)).toBeNull();
  });
});

describe('reasons', () => {
  it('are exactly the codes the service accepts (modules/identity/rules.ts), `other` last', () => {
    expect(VERIFICATION_REJECTION_REASONS.map((r) => r.code)).toEqual([...REJECTION_REASONS]);
    expect(VERIFICATION_REVOCATION_REASONS.map((r) => r.code)).toEqual([...REVOCATION_REASONS]);
    expect(VERIFICATION_REJECTION_REASONS.at(-1)?.code).toBe('other');
    expect(VERIFICATION_REVOCATION_REASONS.at(-1)?.code).toBe('other');
  });
  it('have a label for every code, the system ones included, and an unknown one reads rather than blanks', () => {
    for (const r of [...VERIFICATION_REJECTION_REASONS, ...VERIFICATION_REVOCATION_REASONS]) expect(reasonLabel(r.code)).toBe(r.label);
    expect(reasonLabel('expired')).toBe('The document ended');
    expect(reasonLabel('number_changed')).toBe('The phone number was changed');
    expect(reasonLabel('some_new_code')).toBe('some new code');
    expect(reasonLabel(null)).toBe('No reason recorded');
  });
});

describe('documents', () => {
  it('name every accepted document (decision Q5)', () => {
    for (const t of ['national_id', 'fayda', 'passport', 'driving_licence', 'trade_license']) expect(DOCUMENT_LABELS[t]).toBeTruthy();
    expect(documentLabel('driving_licence')).toBe('Driving licence');
    expect(documentLabel(null)).toBe('Not stated');
    expect(documentLabel('library_card')).toBe('library card');
  });
  it('say which badge a kind earns, with the names of D17', () => {
    expect(kindLabel('identity')).toBe('ID check');
    expect(kindLabel('business_license')).toBe('Business licence');
    expect(kindLabel('something_else')).toBe('something else');
  });
});

describe('name comparison', () => {
  it('says what each result means, and an unknown result is "cannot compare"', () => {
    expect(nameMatchMeta('match').tone).toBe('ok');
    expect(nameMatchMeta('partial').tone).toBe('warn');
    expect(nameMatchMeta('mismatch').tone).toBe('bad');
    expect(nameMatchMeta('unknown').label).toBe('Cannot compare');
    expect(nameMatchMeta('???').label).toBe('Cannot compare');
  });
});

describe('endsLabel', () => {
  const now = new Date('2026-12-02T15:00:00Z');
  it.each([
    ['2026-12-02', 'Ends today', 'soon'],
    ['2026-12-03', 'Ends in 1 day', 'soon'],
    ['2026-12-12', 'Ends in 10 days', 'soon'],
    ['2027-01-01', 'Ends in 30 days', 'soon'],
    ['2027-01-02', 'Ends in 31 days', 'ok'],
    ['2026-12-01', 'Ended 1 day ago', 'past'],
    ['2026-11-20', 'Ended 12 days ago', 'past'],
    [null, 'No end date', 'none'],
  ] as const)('%s', (day, text, tone) => {
    expect(endsLabel(day, now)).toEqual({ text, tone });
  });
  it('adds days to a date for the date field', () => {
    expect(dayFromNow(0, now)).toBe('2026-12-02');
    expect(dayFromNow(30, now)).toBe('2027-01-01');
  });
});
