import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from '@jest/globals';

import { messages } from '@/i18n/messages';

const dir = join(__dirname, '../app/(tabs)');
const layout = readFileSync(join(dir, '_layout.tsx'), 'utf8');

describe('the tab bar (S6.4): Home, Favorites, Inbox, Account, with Search reached from Home', () => {
  it('has exactly those five screens, in that order', () => {
    expect([...layout.matchAll(/<Tabs\.Screen\s+name="([a-z]+)"/g)].map((m) => m[1])).toEqual(['index', 'search', 'favorites', 'inbox', 'account']);
    expect(readdirSync(dir).filter((f) => f !== '_layout.tsx').map((f) => f.replace('.tsx', '')).sort()).toEqual(['account', 'favorites', 'inbox', 'index', 'search']);
  });

  it('keeps Search out of the bar (Home has the button; five tabs plus Add were too tight) but NAVIGABLE', () => {
    const search = layout.match(/name="search"\s+options=\{\{([\s\S]*?)\n\s*\}\}\s*\/>/)?.[1] ?? '';
    expect(search).not.toBe('');
    // Regression (v1.3.0): Expo Router 58 turns `href: null` into `hidden`, and a focused hidden tab is replaced by Home, so
    // `router.push('/search')` and `gezalink://search` landed on Home. Strip comments, then check the option itself.
    const code = search.replace(/\/\/.*$/gm, '');
    expect(code).not.toMatch(/href\s*:/);
    expect(code).toMatch(/tabBarItemStyle:\s*\{\s*display:\s*'none'\s*\}/);
  });

  it('draws no bar item for Search through the bar filter, which is what keeps Home highlighted', () => {
    const bar = readFileSync(join(__dirname, '../components/navigation/tab-bar.tsx'), 'utf8');
    expect(bar).toMatch(/state\.routes\.filter\(\(r\) => isBarTab\(descriptors\[r\.key\]\?\.options\)\)/);
  });

  it('names them the way the plan does, in both languages', () => {
    expect([messages.en['tabs.explore'], messages.en['tabs.search'], messages.en['tabs.inbox'], messages.en['tabs.saved'], messages.en['tabs.account']]).toEqual([
      'Home',
      'Search',
      'Inbox',
      'Favorites',
      'Account',
    ]);
    for (const key of ['tabs.explore', 'tabs.search', 'tabs.inbox', 'tabs.saved', 'tabs.account', 'tabs.exploreA11y', 'tabs.inboxA11y', 'tabs.savedA11y', 'tabs.accountA11y'] as const) {
      expect([key, String(messages.am[key]).length > 0]).toEqual([key, true]);
    }
  });

  it('draws the Inbox tab only while messaging is on, and an unread badge on it', () => {
    expect(layout).toMatch(/href: inboxOn \? undefined : null/);
    expect(layout).toMatch(/tabBarBadge: unreadBadgeText\(unread\)/);
    expect(layout).toMatch(/useFlag\('v2_messaging'\)/);
  });
});
