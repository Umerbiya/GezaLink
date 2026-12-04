/**
 * S6.1: the dashboard, the flag console, the settings editor and its history rendered to static HTML with realistic data. Not a pixel
 * check: it proves each view renders without throwing in the states that matter (each role's sections, a queue past its SLA, an empty
 * queue, a flag with a narrow audience, a settings group with a word list, a history with a diff) and that the facts staff need are in
 * the markup, in words and not only in colour.
 */
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';

vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: () => {}, push: () => {} }) }));
vi.mock('@Gezalink/api/modules/admin/actions', () => {
  const ok = async () => ({ data: {}, error: null });
  return { setFlagAction: ok, getFlagHistoryAction: ok, saveSettingsAction: ok };
});

import type { AdminDashboard, FlagAdminRow, SettingsVersion } from '@Gezalink/api/modules/admin';
import { AdminDashboardView } from '@/components/dashboard/AdminDashboardView';
import { FlagsConsole } from '@/components/flags/FlagsConsole';
import { SettingsEditor } from '@/components/settings/SettingsEditor';
import { SettingsHistory } from '@/components/settings/SettingsHistory';

const html = (el: ReturnType<typeof createElement>) => renderToStaticMarkup(el);
const text = (s: string) => s.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');

const SLA = { moderation_hours: 24, verification_hours: 48, payment_hours: 24 };
const platform = { listings_active: 1240, listings_new_today: 18, listings_new_7d: 131, users_new_today: 42, users_new_7d: 300 };
const moderation = {
  listings_pending: 9, listings_breached: 2, listings_oldest_minutes: 31 * 60, spot_checks_open: 4, reports_open: 3,
  verifications_pending: 0, verifications_breached: 0, verifications_oldest_minutes: null,
};
const payments = {
  receipts_waiting: 5, receipts_breached: 1, receipts_oldest_minutes: 26 * 60, awaiting_payment_orders: 7,
  revenue_today: { orders: 3, total: '4600.5' }, revenue_month: { orders: 41, total: '58250' },
};
const monetization = {
  boosts_live: { premium: 6, featured: 11 }, boosts_scheduled: 2,
  subscriptions: {
    active: 14, past_due: 1,
    by_plan: [
      { code: 'agency', name: 'Agency', active: 3, past_due: 0 },
      { code: 'basic', name: 'Basic', active: 4, past_due: 0 },
      { code: 'pro', name: 'Pro', active: 7, past_due: 1 },
    ],
  },
  funnel: { days: 30, drafts: 200, slot: 120, paid_slot: 30, live: 90 },
};
const dash = (over: Partial<AdminDashboard>): AdminDashboard => ({
  moderation: null, payments: null, monetization: null, platform, sla: SLA, generated_at: '2026-12-04T09:30:00Z', ...over,
});

describe('the dashboard', () => {
  it('admin sees every section, with the state of each queue in words', () => {
    const out = text(html(createElement(AdminDashboardView, { data: dash({ moderation, payments, monetization }) })));
    for (const h of ['Moderation', 'Payments', 'Marketplace', 'Boosts and plans', 'From draft to live']) expect(out, h).toContain(h);
    expect(out).toContain('2 past the 24 h SLA');
    expect(out).toContain('Oldest: 1 d 7 h');
    expect(out).toContain('Nothing waiting'); // the empty verification queue
    expect(out).toContain('1 past the 24 h SLA'); // the receipt queue
    expect(out).toContain('4,600.50'); // revenue today, as money
    expect(out).toContain('58,250.00');
    expect(out).toContain('1,240');
    expect(out).toContain('Pro plan');
    expect(out).toContain('1 past due');
    expect(out).toContain('30 paid, 90 free window');
  });

  it('every queue tile links to the queue it counts', () => {
    const out = html(createElement(AdminDashboardView, { data: dash({ moderation, payments, monetization }) }));
    for (const href of ['/admin/moderation/listings', '/admin/moderation/reports', '/admin/verifications', '/admin/payments', '/admin/orders?status=awaiting_payment', '/admin/revenue']) {
      expect(out, href).toContain(`href="${href}"`);
    }
  });

  it('a moderator is not shown money, and finance is not shown moderation', () => {
    const mod = text(html(createElement(AdminDashboardView, { data: dash({ moderation }) })));
    expect(mod).toContain('Moderation');
    expect(mod).not.toContain('Payments');
    expect(mod).not.toContain('Revenue');
    expect(mod).not.toContain('Boosts and plans');
    expect(mod).toContain('Marketplace');

    const fin = text(html(createElement(AdminDashboardView, { data: dash({ payments, monetization }) })));
    expect(fin).toContain('Payments');
    expect(fin).not.toContain('Listings awaiting review');
    expect(fin).not.toContain('Verifications waiting');
  });

  it('renders with every queue empty and a funnel with nothing in it', () => {
    const empty = dash({
      moderation: { ...moderation, listings_pending: 0, listings_breached: 0, listings_oldest_minutes: null, spot_checks_open: 0, reports_open: 0 },
      payments: { ...payments, receipts_waiting: 0, receipts_breached: 0, receipts_oldest_minutes: null, awaiting_payment_orders: 0, revenue_today: { orders: 0, total: '0' }, revenue_month: { orders: 0, total: '0' } },
      monetization: { ...monetization, funnel: { days: 30, drafts: 0, slot: 0, paid_slot: 0, live: 0 }, subscriptions: { active: 0, past_due: 0, by_plan: [] } },
    });
    const out = text(html(createElement(AdminDashboardView, { data: empty })));
    expect(out).toContain('Nothing waiting');
    expect(out).toContain('None holds a slot yet');
    expect(out).toContain('0 orders');
    expect(out).not.toContain('NaN');
  });
});

const flag = (over: Partial<FlagAdminRow>): FlagAdminRow => ({
  key: 'v2_offers', enabled: false, audience: {}, description: 'Offers on a thread.', updated_at: '2026-12-03T10:00:00Z', updated_by_name: 'Ada Admin', ...over,
});

describe('the flag console', () => {
  it('shows each flag with its audience as a sentence, who changed it and when', () => {
    const out = text(html(createElement(FlagsConsole, {
      flags: [flag({}), flag({ key: 'v2_viewings', enabled: true, audience: { roles: ['admin', 'moderator'], percent: 10 } }), flag({ key: 'v2_messaging', enabled: true })],
    })));
    expect(out).toContain('v2_offers');
    expect(out).toContain('Off for everyone');
    expect(out).toContain('On for Admin and Moderator and 10% of members');
    expect(out).toContain('On for everyone');
    expect(out).toContain('by Ada Admin');
    expect(out).toContain('Offers on a thread.');
  });

  it('has a switch, a checkbox per role and a save that waits for a change', () => {
    const out = html(createElement(FlagsConsole, { flags: [flag({})] }));
    expect(out).toContain('role="switch"');
    // four role boxes (the switch carries one hidden checkbox of its own, for form posts)
    expect((out.match(/type="checkbox"/g) ?? []).length).toBe(5);
    expect(text(out)).toContain('Admin Moderator Finance Members');
    expect(out).toMatch(/<button[^>]*disabled[^>]*>Save<\/button>/);
  });
});

const values = {
  billing_enforce: false, free_window_duration_days: 30, vat_rate: 0.15, premium_slots_per_page: 3, featured_slots_per_city: 4,
  spot_check_rate: 0.2, banned_words_en: ['western union', 'bitcoin'], banned_words_am: ['ቢትኮይን'], flagged_words_en: ['processing fee'], flagged_words_am: [],
  offer_counter_cap: 3, offer_response_hours: 72, reveal_daily_limit: 20, badge_fast_reply_hours: 4, badge_fast_reply_min_threads: 5,
  call_center_phone: '+251960010010', company_whatsapp: null, company_telegram: '@gezalink',
};

describe('the settings editor', () => {
  it('renders the six groups, each field with its label, its help and its saved value', () => {
    const out = html(createElement(SettingsEditor, { values }));
    const t = text(out);
    for (const g of ['Billing and boosts', 'Moderation', 'Offers', 'Rate limits', 'Badges', 'Company contact']) expect(t, g).toContain(g);
    expect(t).toContain('Charge listing fees');
    expect(t).toContain('Counter-offers per side');
    expect(out).toContain('value="72"');
    expect(out).toContain('value="0.15"');
    expect(out).toContain('value="+251960010010"');
    expect(out).toContain('western union\nbitcoin');
    expect(out).toContain('role="switch"');
    expect((out.match(/<form/g) ?? []).length).toBe(6);
  });

  it('every field is labelled for its input, and every save starts disabled until something changes', () => {
    const out = html(createElement(SettingsEditor, { values }));
    for (const id of ['setting-offer_counter_cap', 'setting-banned_words_en', 'setting-billing_enforce']) expect(out, id).toContain(`for="${id}"`);
    expect((out.match(/disabled=""[^>]*>Save /g) ?? []).length).toBe(6);
  });
});

describe('the settings history', () => {
  const versions: SettingsVersion[] = [
    {
      version_id: 'v3', saved_at: '2026-12-04T08:00:00Z', saved_by_id: 'a', saved_by_name: 'Ada Admin', note: 'Tighten offers', oldest: false,
      changes: [
        { key: 'offer_counter_cap', label: 'Counter-offers per side', group: 'offers', from: '3', to: '5' },
        { key: 'banned_words_en', label: 'Banned words and phrases, English', group: 'moderation', from: '2 entries', to: '2 entries', added: ['gamma'], removed: ['alpha'] },
      ],
    },
    { version_id: 'v2', saved_at: '2026-12-01T08:00:00Z', saved_by_id: null, saved_by_name: null, note: null, oldest: true, changes: [] },
  ];

  it('shows who, when, why and what changed, including the words added and removed', () => {
    const out = text(html(createElement(SettingsHistory, { versions })));
    expect(out).toContain('Current version');
    expect(out).toContain('Ada Admin');
    expect(out).toContain('“Tighten offers”');
    expect(out).toContain('Counter-offers per side: 3 → 5');
    expect(out).toContain('added “gamma”');
    expect(out).toContain('removed “alpha”');
    expect(out).toContain('The system');
    expect(out).toContain('The oldest version on record');
  });

  it('says so when there is nothing yet', () => {
    expect(text(html(createElement(SettingsHistory, { versions: [] })))).toContain('No versions yet');
  });
});
