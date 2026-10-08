import { describe, expect, it } from 'vitest';

import { resolveStaffNotificationHref } from './notification-link';

const ID = '3f2b8c1e-9d4a-4e6b-8a57-1c2d3e4f5a6b';

describe('resolveStaffNotificationHref', () => {
  it('passes the new workflow routes through, with query and hash', () => {
    expect(resolveStaffNotificationHref(`/admin/requirements/${ID}`)).toBe(`/admin/requirements/${ID}`);
    expect(resolveStaffNotificationHref(`/admin/intake/inquiries/${ID}`)).toBe(`/admin/intake/inquiries/${ID}`);
    expect(resolveStaffNotificationHref('/admin/follow-ups?due=now#row-1')).toBe('/admin/follow-ups?due=now#row-1');
  });

  it('maps customer-style links written for staff recipients to admin routes', () => {
    expect(resolveStaffNotificationHref(`/offers/${ID}`, 'offer_fell_through')).toBe(`/admin/offers/${ID}`);
    expect(resolveStaffNotificationHref('/offers')).toBe('/admin/offers');
    expect(resolveStaffNotificationHref('/appointments')).toBe('/admin/showings');
  });

  it('lets the four redirected legacy shapes through to next.config.ts', () => {
    for (const p of [`/admin/leads/${ID}`, `/admin/call-center/lead/${ID}`, `/admin/call-center/requests/${ID}`, `/admin/call-center/${ID}`]) {
      expect(resolveStaffNotificationHref(p)).toBe(p);
    }
  });

  it('sends every other retired-tree link to /admin/requirements', () => {
    for (const p of ['/admin/leads', '/admin/call-center/offers', '/admin/call-center/ghost#ghost-row-1', `/admin/advisor/cases/${ID}`, '/admin/advisor/availability']) {
      expect(resolveStaffNotificationHref(p), p).toBe('/admin/requirements');
    }
  });

  it('rewrites pre-/admin portal links', () => {
    expect(resolveStaffNotificationHref('/dashboard/schedule/showings')).toBe('/admin/schedule');
    expect(resolveStaffNotificationHref('/dashboard/leases')).toBe('/admin/lease-contracts');
    expect(resolveStaffNotificationHref('/dashboard/finance/my-ledger')).toBe('/admin/finance/my-ledger');
  });

  it('gives legacy lead templates a landing page when the link is unusable, and others none', () => {
    expect(resolveStaffNotificationHref(null, 'lead_assigned')).toBe('/admin/requirements');
    expect(resolveStaffNotificationHref('/(tabs)/profile', 'sla_breach_alert')).toBe('/admin/requirements');
    expect(resolveStaffNotificationHref(null, 'showing_executor_assigned')).toBeNull();
    expect(resolveStaffNotificationHref('/(tabs)/profile', 'showing_executor_assigned')).toBeNull();
  });
});
