import { describe, expect, it } from '@jest/globals';

import { isBarTab } from '@/lib/bar-tabs';

describe('isBarTab: which routes the floating bar draws', () => {
  it('draws an ordinary tab', () => {
    expect(isBarTab({})).toBe(true);
    expect(isBarTab(undefined)).toBe(true);
    expect(isBarTab({ href: undefined, tabBarItemStyle: undefined })).toBe(true);
  });

  it('skips Search, hidden with display: none (the tab stays navigable)', () => {
    expect(isBarTab({ tabBarItemStyle: { display: 'none' } })).toBe(false);
    expect(isBarTab({ tabBarItemStyle: [{ flex: 1 }, { display: 'none' }] })).toBe(false);
    expect(isBarTab({ tabBarItemStyle: [[{ display: 'none' }]] })).toBe(false);
  });

  it('skips a screen with href: null (the Inbox while its flag is off)', () => {
    expect(isBarTab({ href: null })).toBe(false);
  });

  it('keeps a tab whose style hides nothing, and lets a later entry win', () => {
    expect(isBarTab({ tabBarItemStyle: { display: 'flex' } })).toBe(true);
    expect(isBarTab({ tabBarItemStyle: [{ display: 'none' }, { display: 'flex' }] })).toBe(true);
    expect(isBarTab({ tabBarItemStyle: [null, false, undefined] })).toBe(true);
  });
});
