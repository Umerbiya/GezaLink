/**
 * S6.2: the users list, a person's page for each staff role, the status controls and the staff console rendered to static HTML. Not a pixel
 * check: it proves each view renders in the states that matter (a filtered list, an empty one, a section the role does not hold, a
 * suspended person, an invited staff member, one's own row) and that the facts staff need are in the markup, in words and not only in colour.
 */
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';

vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: () => {}, push: () => {} }) }));
vi.mock('@Gezalink/api', () => ({ reauthenticate: async () => ({ error: null }) }));
vi.mock('@Gezalink/api/modules/identity/actions', () => {
  const ok = async () => ({ data: {}, error: null });
  return { setUserStatusAction: ok, assignStaffRoleAction: ok, inviteStaffAction: ok };
});

import type { StaffRow, UserDetail, UserSearchResult } from '@Gezalink/api/modules/identity';
import { StaffConsole } from '@/components/staff/StaffConsole';
import { UserAuditTrail, UserDetailView } from '@/components/users/UserDetailView';
import { RemovalImpact, UserStatusControls } from '@/components/users/UserStatusControls';
import { UsersListView } from '@/components/users/UsersListView';

const html = (el: ReturnType<typeof createElement>) => renderToStaticMarkup(el);
const text = (s: string) => s.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');

const ID = '8f6c2f5e-5d0d-4d58-9a61-0a4c8d5b7c11';
const row = (over: Partial<UserSearchResult['rows'][number]> = {}): UserSearchResult['rows'][number] => ({
  id: ID, full_name: 'Sara Bekele', email: 'sara@example.com', phone_number: '+251911000111', role: 'user', account_type: 'agency', status: 'active',
  created_at: '2026-11-02T08:00:00Z', trust_badges: ['phone_verified', 'verified_agency'], plan_code: 'pro', plan_status: 'past_due', listings_total: 7, reports_open: 2, ...over,
});
const result = (rows: UserSearchResult['rows'], total = rows.length): UserSearchResult => ({ rows, total, page: 1, page_size: 25 });

const detail = (over: Partial<UserDetail> = {}): UserDetail => ({
  profile: {
    id: ID, full_name: 'Sara Bekele', email: 'sara@example.com', phone_number: '+251911000111', role: 'user', account_type: 'agency', status: 'active',
    deleted_at: null, created_at: '2026-11-02T08:00:00Z', updated_at: '2026-12-01T08:00:00Z', last_sign_in_at: null,
    trust_badges: ['verified_agency'], member_badge: 'Pro member', agency: { business_name: 'Bekele Homes', slug: 'bekele-homes' },
  },
  verifications: [{ id: 'v1', kind: 'business_license', status: 'approved', reason_code: null, expires_on: '2027-06-30', reviewed_at: '2026-11-05T08:00:00Z', created_at: '2026-11-04T08:00:00Z' }],
  listings: [{ id: 'l1', title: '2-bed apartment, Bole', status: 'active', created_at: '2026-11-10T08:00:00Z', expires_at: '2026-12-30T08:00:00Z' }],
  listings_total: 1,
  listings_active: 1,
  listings_open: 1,
  orders: [{ id: 'o1', reference: '7k3p9q', status: 'confirmed', total: '1150', currency: 'ETB', created_at: '2026-11-11T08:00:00Z' }],
  subscriptions: [{ id: 's1', plan_code: 'pro', plan_name: 'Pro', status: 'past_due', billing_period: 'monthly', current_period_end: '2026-12-01T00:00:00Z', grace_until: '2026-12-08T00:00:00Z', ended_at: null, end_reason: null }],
  reports: {
    listing: [{ id: 'r1', listing_id: 'l1', listing_reference: 'GZ-2026-000125', listing_title: '2-bed apartment, Bole', reasons: ['misleading_price'], status: 'pending', created_at: '2026-12-02T08:00:00Z' }],
    message: [{ id: 'm1', conversation_id: 'c1', reason: 'scam', status: 'open', created_at: '2026-12-03T08:00:00Z' }],
  },
  audit: [{ id: 'a1', action: 'user_suspended', entity_type: 'profile', actor_id: 'x', actor_name: 'Mona Moderator', old_value: null, new_value: { reason: 'Scam' }, note: 'Account suspended: Scam', created_at: '2026-12-03T09:00:00Z' }],
  audit_scope: 'all',
  can: { suspend: true, reinstate: false, grant: true, manage_staff: true },
  ...over,
});

describe('the users list', () => {
  it('shows each person with role, account, badges, plan, listings and open reports, and links to the page', () => {
    const out = html(createElement(UsersListView, { result: result([row()]), filters: {} }));
    expect(out).toContain(`href="/admin/users/${ID}"`);
    const t = text(out);
    for (const w of ['Sara Bekele', 'sara@example.com', 'Agency', 'Phone verified', 'Verified Agency', 'pro · past due', 'Joined']) expect(t, w).toContain(w);
    expect(t).toContain('1 person');
  });

  it('keeps the filters in the form and offers Clear only when one is set', () => {
    const filtered = html(createElement(UsersListView, { result: result([row()]), filters: { q: 'sara', status: 'suspended', plan: 'none' } }));
    expect(filtered).toContain('value="sara"');
    expect(filtered).toMatch(/<option value="suspended" selected/);
    expect(filtered).toContain('>Clear<');
    expect(html(createElement(UsersListView, { result: result([row()]), filters: {} }))).not.toContain('>Clear<');
  });

  it('says so when no one matches, and a suspended person carries the word, not only a colour', () => {
    expect(text(html(createElement(UsersListView, { result: result([]), filters: { q: 'zzz' } })))).toContain('No one matches these filters');
    expect(text(html(createElement(UsersListView, { result: result([row({ status: 'suspended' })]), filters: {} })))).toContain('Suspended');
  });

  it('links the next page with the filters kept', () => {
    const out = html(createElement(UsersListView, { result: { ...result([row()], 60), page: 1 }, filters: { role: 'staff' } }));
    expect(out).toContain('href="/admin/users?role=staff&amp;page=2"');
  });
});

describe('a person’s page', () => {
  it('an Admin sees every section', () => {
    const t = text(html(createElement(UserDetailView, { detail: detail() })));
    for (const w of ['Profile', 'Listings (1)', 'Verifications', 'Reports against this person', 'Orders', 'Subscriptions', 'Bekele Homes', 'Business licence', 'Past due', 'grace to', 'Message report', 'Never']) {
      expect(t, w).toContain(w);
    }
    expect(html(createElement(UserDetailView, { detail: detail() }))).toContain('/admin/payments/o1');
  });

  it('a section the role does not hold is not drawn at all', () => {
    const t = text(html(createElement(UserDetailView, { detail: detail({ orders: null, subscriptions: null }) })));
    expect(t).not.toContain('Orders');
    expect(t).not.toContain('Subscriptions');
    const fin = text(html(createElement(UserDetailView, { detail: detail({ verifications: null, reports: null }) })));
    expect(fin).not.toContain('Verifications');
    expect(fin).not.toContain('Reports against');
    expect(fin).toContain('Orders');
  });

  it('empty sections say what is missing', () => {
    const t = text(html(createElement(UserDetailView, { detail: detail({ listings: [], listings_total: 0, orders: [], subscriptions: [], verifications: [], reports: { listing: [], message: [] } }) })));
    for (const w of ['No listings', 'None submitted', 'No orders', 'No subscription', 'No reports']) expect(t, w).toContain(w);
  });

  it('the audit trail says whose entries it shows', () => {
    const all = text(html(createElement(UserAuditTrail, { detail: detail() })));
    expect(all).toContain('Account suspended');
    expect(all).toContain('Mona Moderator');
    expect(all).toContain('Everything done to this account');
    expect(text(html(createElement(UserAuditTrail, { detail: detail({ audit_scope: 'own', audit: [] }) })))).toContain('Only the entries you made');
  });
});

describe('the status controls', () => {
  const props = { id: ID, name: 'Sara Bekele', activeListings: 2, openListings: 3 };
  it('offers only what the matrix allows this caller on this person', () => {
    const suspendOnly = html(createElement(UserStatusControls, { ...props, can: { suspend: true, reinstate: false }, canRemove: false }));
    expect(suspendOnly).toContain('>Suspend<');
    expect(suspendOnly).not.toContain('Reinstate');
    expect(suspendOnly).not.toContain('Remove access');
    const reinstate = html(createElement(UserStatusControls, { ...props, can: { suspend: false, reinstate: true }, canRemove: true }));
    expect(reinstate).toContain('>Reinstate<');
    expect(reinstate).toContain('Remove access');
    expect(html(createElement(UserStatusControls, { ...props, can: { suspend: false, reinstate: false }, canRemove: false }))).toBe('');
  });
});

describe('the remove-access dialog (DEC-9)', () => {
  it('says how many listings will be archived, and that the archive is final', () => {
    const t = text(html(createElement(RemovalImpact, { openListings: 3 })));
    expect(t).toContain('3 listings');
    expect(t).toContain('will be archived');
    expect(t).toContain('cannot be brought back');
    expect(text(html(createElement(RemovalImpact, { openListings: 1 })))).toContain('1 listing (');
  });

  it('says so when there is nothing to archive', () => {
    expect(text(html(createElement(RemovalImpact, { openListings: 0 })))).toContain('no listings to archive');
  });
});

describe('the staff console', () => {
  const staff = (over: Partial<StaffRow> = {}): StaffRow => ({
    id: ID, full_name: 'Mona Moderator', email: 'mona@example.com', phone_number: null, role: 'moderator', status: 'active',
    created_at: '2026-11-02T08:00:00Z', last_sign_in_at: '2026-12-03T08:00:00Z', invited: false, ...over,
  });

  it('lists the staff with role, state and last sign-in, and a role select and Revoke per row', () => {
    const out = html(createElement(StaffConsole, { staff: [staff(), staff({ id: 'x2', full_name: 'Newt Invited', invited: true, last_sign_in_at: null })], selfId: 'me' }));
    const t = text(out);
    for (const w of ['Mona Moderator', 'mona@example.com', 'Active', 'Invited', 'Never', 'Invite staff', 'Every staff sign-in needs the emailed code']) expect(t, w).toContain(w);
    expect(out.match(/>Revoke</g)).toHaveLength(2);
    expect(out).toContain('for="role-');
  });

  it('your own row has no controls, and the last Admin cannot be demoted from here', () => {
    const own = html(createElement(StaffConsole, { staff: [staff({ id: 'me', role: 'admin' })], selfId: 'me' }));
    expect(text(own)).toContain('You cannot change your own access');
    expect(own).not.toContain('>Revoke<');
    // one active Admin in the list who is not the viewer (a backstop: the viewer of this page is always an Admin themselves)
    const last = html(createElement(StaffConsole, { staff: [staff({ id: 'a2', role: 'admin', full_name: 'Only Admin' })], selfId: 'me' }));
    expect(last).toMatch(/<select[^>]*disabled/);
    expect(last).toMatch(/<button[^>]*disabled[^>]*>Revoke</);
  });

  it('a suspended staff member shows the word', () => {
    expect(text(html(createElement(StaffConsole, { staff: [staff({ status: 'suspended' })], selfId: 'me' })))).toContain('Suspended');
  });
});
