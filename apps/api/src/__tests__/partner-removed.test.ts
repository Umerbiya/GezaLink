/**
 * v2 S1.5: the partner-only RPCs (removal-inventory §5, group 1) have no route at all.
 *
 * S1.2 answered them `410 gone_upgrade_required` while their `http-map.ts` entries still existed;
 * S1.5 removed the entries, so a stale partner build now gets the router's 404. The compatibility
 * window group (group 2) is the opposite: still mapped, until Stage 2 stubs it with a 410.
 */
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { statusForCode } from '../errors.ts';
import { HTTP_MAP } from '../rpc/http-map.ts';

const repoRoot = resolve(import.meta.dirname, '../../../..');

/** The 41 RPCs partner-app alone called. Spelled out so the test does not depend on the map it checks. */
const PARTNER_ONLY_RPCS = [
  'get_broker_context', 'get_broker_dashboard', 'list_broker_listings', 'get_broker_listing',
  'upsert_broker_listing', 'set_broker_listing_status', 'delete_broker_listing', 'renew_broker_listing',
  'clear_broker_deal', 'broker_request_video_upload', 'broker_delete_listing_video', 'list_broker_slots',
  'block_broker_slot', 'unblock_broker_slot', 'get_broker_showing', 'start_broker_showing',
  'verify_broker_showing_code', 'complete_broker_showing', 'reschedule_broker_showing',
  'notify_overdue_showings', 'list_broker_deals', 'get_broker_deal', 'close_broker_deal_v2',
  'resubmit_broker_deal', 'abandon_deal', 'raise_dispute', 'list_deal_payment_accounts_v2',
  'get_deal_commission_preview_v2', 'get_offer_agreement', 'save_agreement_draft',
  'capture_signed_agreement', 'mark_agreement_tenant_signed', 'mark_agreement_owner_signed',
  'register_agreement_photo', 'submit_broker_application', 'get_my_last_broker_application',
  'get_broker_notifications', 'mark_broker_notification_read', 'mark_all_broker_notifications_read',
  'request_broker_boost', 'update_partner_profile',
];

/** Inventory §5 group 2: marketplace-app v1 still calls these, so they stay mapped until Stage 2. */
const COMPATIBILITY_WINDOW_RPCS = [
  'submit_offer', 'confirm_offer_draft', 'get_my_offers', 'respond_offer', 'withdraw_offer',
  'get_offer_thread', 'get_offer_contact', 'report_fall_through', 'get_public_offer_counts',
  'get_my_appointments', 'confirm_showing', 'cancel_showing', 'get_my_requirements',
  'cancel_my_requirement', 'get_boost_options', 'request_boost', 'get_my_boost_requests',
  'create_inquiry', 'create_find_me_request', 'owner_clear_deal', 'owner_list_offers', 'become_owner',
];

/**
 * Routes that stay mapped (the two `owner_*` writes among them answer 410 since dec-22 SEC-01).
 * Inventory §5 group 3, plus `get_broker_status` (marketplace-app's auth bootstrap calls it). */
const KEPT_RPCS = [
  'list_cities', 'list_sub_cities', 'get_broker_status', 'get_notification_prefs',
  'update_notification_prefs', 'get_my_notifications', 'register_push_token', 'report_listing',
  'get_my_listings', 'owner_create_listing', 'owner_update_listing',
];

let app: FastifyInstance;

beforeAll(async () => {
  process.env.CRON_SECRET ??= 'test-cron-secret';
  process.env.BETTER_AUTH_SECRET ??= 'test-better-auth-secret-at-least-32-chars';
  const { build } = await import('../server.ts');
  app = build();
  await app.ready();
});

afterAll(async () => {
  await app?.close();
});

describe('partner removal / http-map', () => {
  it.each(PARTNER_ONLY_RPCS)('%s is no longer mapped', (name) => {
    expect(HTTP_MAP[name]).toBeUndefined();
  });

  it('keeps the compatibility-window group mapped', () => {
    for (const name of COMPATIBILITY_WINDOW_RPCS) expect(HTTP_MAP[name], name).toBeDefined();
  });

  it('keeps the inventory §5 "keep" group mapped', () => {
    for (const name of KEPT_RPCS) expect(HTTP_MAP[name], name).toBeDefined();
  });

  it('removes nothing marketplace-app calls', () => {
    const walk = (dir: string): string[] =>
      readdirSync(dir).flatMap((e) => {
        const full = join(dir, e);
        return statSync(full).isDirectory() ? walk(full) : /\.tsx?$/.test(e) ? [full] : [];
      });
    const marketplaceSource = walk(join(repoRoot, 'marketplace-app/src'))
      .map((f) => readFileSync(f, 'utf8'))
      .join('\n');
    for (const name of PARTNER_ONLY_RPCS) {
      // A call site (`apiClient.call('name'`), not a doc comment that mentions the name.
      expect(new RegExp(`\\(\\s*['"]${name}['"]`).test(marketplaceSource), name).toBe(false);
    }
  });
});

describe('partner removal / the routes are gone', () => {
  it('maps gone_upgrade_required to 410, for the Stage 2 stubs', () => {
    expect(statusForCode('gone_upgrade_required')).toBe(410);
  });

  it('answers a removed partner route with 404, signed in or not', async () => {
    for (const url of ['/v1/broker/dashboard', '/v1/broker/listings', '/v1/broker/deals']) {
      const res = await app.inject({ method: 'GET', url });
      expect(res.statusCode, url).toBe(404);
    }
  });
});
