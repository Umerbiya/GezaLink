import { describe, expect, it } from 'vitest';

import { resolveNotificationHref, resolveStaffNotificationHref } from './notification-link';

const ID = '3f2b8c1e-9d4a-4e6b-8a57-1c2d3e4f5a6b';

describe('resolveStaffNotificationHref', () => {
  it('passes links into kept admin routes through, with query and hash', () => {
    expect(resolveStaffNotificationHref('/admin')).toBe('/admin');
    expect(resolveStaffNotificationHref(`/admin/listings/${ID}`)).toBe(`/admin/listings/${ID}`);
    expect(resolveStaffNotificationHref('/admin/listing-reports?status=open#row-1')).toBe('/admin/listing-reports?status=open#row-1');
    expect(resolveStaffNotificationHref('/admin/users/tenants/')).toBe('/admin/users/tenants');
    // S3.3: the moderation console
    expect(resolveStaffNotificationHref(`/admin/moderation/listings/${ID}`)).toBe(`/admin/moderation/listings/${ID}`);
    expect(resolveStaffNotificationHref('/admin/moderation/reports?status=reviewed')).toBe('/admin/moderation/reports?status=reviewed');
  });

  it('drops links into routes S1.3 deleted', () => {
    for (const p of [
      `/admin/requirements/${ID}`,
      `/admin/intake/inquiries/${ID}`,
      '/admin/follow-ups',
      `/admin/offers/${ID}`,
      '/admin/showings',
      '/admin/finance/my-ledger',
      `/admin/leads/${ID}`,
      `/admin/call-center/${ID}`,
      `/admin/legacy/leads/${ID}`,
    ]) {
      expect(resolveStaffNotificationHref(p), p).toBeNull();
    }
  });

  it('drops customer-style links the v1 workflow wrote for staff recipients', () => {
    expect(resolveStaffNotificationHref(`/offers/${ID}`)).toBeNull();
    expect(resolveStaffNotificationHref('/appointments')).toBeNull();
  });

  it('rewrites pre-/admin portal links, and keeps only the kept ones', () => {
    expect(resolveStaffNotificationHref('/dashboard/listings')).toBe('/admin/listings');
    expect(resolveStaffNotificationHref('/dashboard/schedule/showings')).toBeNull();
    expect(resolveStaffNotificationHref('/dashboard/finance/my-ledger')).toBeNull();
  });

  it('returns null for no link or one this app cannot render', () => {
    expect(resolveStaffNotificationHref(null)).toBeNull();
    expect(resolveStaffNotificationHref('/(tabs)/profile')).toBeNull();
  });
});

describe('resolveNotificationHref', () => {
  it('keeps the surfaces the marketplace still has', () => {
    expect(resolveNotificationHref('/listing/abc')).toBe('/listings/abc');
    expect(resolveNotificationHref('/account/profile')).toBe('/account/profile');
    expect(resolveNotificationHref('/account/verification')).toBe('/account/verification');
  });

  it('sends the lister notices to the web dashboard (S3.5)', () => {
    expect(resolveNotificationHref('/owner')).toBe('/dashboard');
    expect(resolveNotificationHref('/owner/abc-123')).toBe('/dashboard/listings/abc-123/edit');
    expect(resolveNotificationHref('/dashboard/listings/abc-123/edit')).toBe('/dashboard/listings/abc-123/edit');
  });

  it('no longer resolves the removed discounts and requests surfaces', () => {
    expect(resolveNotificationHref('/discounts')).toBeNull();
    expect(resolveNotificationHref('/account/requests')).toBeNull();
    expect(resolveNotificationHref('/account/leads')).toBeNull();
  });
});

describe('resolveNotificationHref: the inbox (S5.6)', () => {
  it('opens the thread a message push names, and the inbox for a digest', () => {
    expect(resolveNotificationHref('/inbox/5f0c1b6e-0000-4000-8000-000000000001')).toBe('/inbox/5f0c1b6e-0000-4000-8000-000000000001');
    expect(resolveNotificationHref('/inbox')).toBe('/inbox');
    expect(resolveNotificationHref('/inbox/')).toBe('/inbox');
  });
});
