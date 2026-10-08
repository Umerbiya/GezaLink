import { describe, expect, it } from 'vitest';
import { WORKSPACE_TABS } from '@/components/advisor/advisor-meta';
import { parseTab, TAB_LABEL } from './requirement-meta';

describe('parseTab', () => {
  it('accepts every tab the dashboard can link to', () => {
    for (const t of WORKSPACE_TABS) expect(parseTab(t)).toBe(t);
  });
  it('treats a missing or unknown tab as overview', () => {
    expect(parseTab(undefined)).toBe('overview');
    expect(parseTab('nope')).toBe('overview');
    expect(parseTab(['offers', 'x'])).toBe('offers');
  });
  it('labels every tab', () => {
    for (const t of WORKSPACE_TABS) expect(TAB_LABEL[t]).toBeTruthy();
  });
});
