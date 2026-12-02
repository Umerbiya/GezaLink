import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

import { AGENCY_ERROR_CODES, DASHBOARD_ERROR_CODES, errorKey } from './lister-errors';

const msgs = (l: string) => JSON.parse(readFileSync(join(__dirname, '..', 'messages', `${l}.json`), 'utf8'));

describe('errorKey', () => {
  it('maps a known code to its own copy and anything else to the generic line', () => {
    expect(errorKey('dashboard', { code: 'CONFLICT', message: 'invalid_status' })).toBe('errors.invalid_status');
    expect(errorKey('dashboard', { code: 'UNAUTHENTICATED', message: 'You are not signed in.' })).toBe('errors.UNAUTHENTICATED');
    expect(errorKey('dashboard', { code: 'INTERNAL', message: 'boom' })).toBe('errors.generic');
    expect(errorKey('agencyForm', { code: 'CONFLICT', message: 'slug_taken' })).toBe('errors.slug_taken');
    expect(errorKey('agencyForm', null)).toBe('errors.generic');
  });

  it.each(['en', 'am'])('has copy in %s for every code', (l) => {
    const m = msgs(l);
    for (const c of [...DASHBOARD_ERROR_CODES, 'UNAUTHENTICATED', 'generic']) expect(m.dashboard.errors[c], `dashboard ${c}`).toBeTruthy();
    for (const c of [...AGENCY_ERROR_CODES, 'generic']) expect(m.agencyForm.errors[c], `agency ${c}`).toBeTruthy();
  });
});
