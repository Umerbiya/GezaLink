/**
 * dec-22 TEST-01: every function a request can run that writes is on a list somebody read.
 *
 * SEC-01 passed every test: nine v1 functions that skipped review, payment and ranking stayed executable and routed because nothing
 * asked "should this write path still be open?". This asks it. A request runs as `authenticated` or `anon` (`withUser`), so a new
 * function either role can execute that writes fails here until it is added below **with the reason it may**.
 *
 * "Writes" is read from the source: an INSERT, UPDATE, DELETE, TRUNCATE or `EXECUTE format` in the body, or a call to a function
 * that writes. Privileges are those of production, where the baseline's functions have no `PUBLIC` execute (see
 * `packages/api/src/__tests__/function-acl.db.test.ts`). Trigger functions cannot be called and are left out.
 */
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { beforeAll, describe, expect, it } from 'vitest';
import { prisma } from '@Gezalink/database';

import { RPCS } from '../rpc/registry.ts';

const hasDatabase = Boolean(process.env.DATABASE_URL);

const CHAT = 'messaging: the caller must be an active user and a participant (`_chat_uid`)';
const OFFER = 'offer door: the caller must be an active user on their side of the offer (`_chat_uid`)';
const VIEWING = 'viewing door: the caller must be an active user on their side of the viewing (`_chat_uid`)';
const IMPORT = 'agent inventory import: active Admin only (`_import_actor`)';
const STAFF = 'staff only (`_require_staff`)';
const OWN = 'acts only for the caller (`auth.uid()`)';
const BILLING = 'billing door used by the billing and listing services; checks the caller (`auth.uid()`)';
const LISTING = 'listing door used by the listing services; checks the caller and their role';
const PREFS = 'the caller\'s own notification settings (`_notification_caller`)';

/** Function → why a member's request may run it although it writes. */
const ALLOWED_WRITERS: Record<string, string> = {
  // listings, revisions, verification, moderation
  _move_listing: 'the listing status door: checks owner or staff and the transition; no route calls it',
  _auto_publish_listing: LISTING,
  _publish_renewed_listing: LISTING,
  _record_listing_check_run: LISTING,
  _move_revision: LISTING,
  _revision_media_carry: LISTING,
  _request_live_edit_spot_check: OWN,
  _stamp_listing_review: 'staff approval records the reviewed content; checks the caller\'s role',
  _move_verification: STAFF,
  _review_spot_check: STAFF,
  _enqueue_listing_notification: STAFF,
  ensure_lister_account: 'makes the caller an individual lister at their first listing, nothing else',
  become_agency: OWN,
  update_agency_profile: OWN,
  // billing
  _move_order: BILLING,
  _consume_listing_slot: BILLING,
  _release_listing_slot: BILLING,
  _consume_boost: BILLING,
  _apply_boost: BILLING,
  _cancel_my_boost: BILLING,
  _cancel_my_subscription: BILLING,
  _downgrade_my_subscription: BILLING,
  _grant_entitlement: 'staff grant; the function checks the caller',
  // engagement
  _open_conversation: CHAT,
  _send_message: CHAT,
  _edit_message: CHAT,
  _delete_message: CHAT,
  _hide_message: CHAT,
  _mark_conversation_read: CHAT,
  _set_conversation_flags: CHAT,
  _report_message: CHAT,
  _block_user: CHAT,
  _unblock_user: CHAT,
  _reveal_phone: 'logs the reveal in the transaction that returns the number; active user, daily limit',
  _set_my_contact_preferences: CHAT,
  _submit_offer: OFFER,
  _counter_offer: OFFER,
  _accept_offer: OFFER,
  _decline_offer: OFFER,
  _withdraw_offer: OFFER,
  _rescind_offer: OFFER,
  _request_viewing: VIEWING,
  _confirm_viewing: VIEWING,
  _decline_viewing: VIEWING,
  _reschedule_viewing: VIEWING,
  _cancel_viewing: VIEWING,
  _finish_viewing: VIEWING,
  _record_listing_events: 'analytics counters, guests included; capped per call and ignores the lister\'s own and hidden listings',
  report_listing: 'a guest or a user reports a discoverable listing that is not theirs',
  // notifications and account
  _set_notification_locale: PREFS,
  _set_notification_preference: PREFS,
  register_push_token: OWN,
  mark_notification_read: OWN,
  mark_all_notifications_read: OWN,
  delete_notification: OWN,
  update_notification_prefs: OWN,
  update_my_avatar: 'the caller\'s own avatar; only a key in their own folder',
  owner_notify_self: 'writes a notice to the caller only; no route calls it',
  _delete_my_account: 'the caller deletes their own account',
  // staff consoles
  _moderation_read_conversation: 'staff read of a reported thread; writes the audit row',
  _resolve_conversation_reports: STAFF,
  _set_profile_status: STAFF,
  _staff_assign: STAFF,
  _set_feature_flag: STAFF,
  _settings_current: 'staff read; inserts the first configuration row if there is none',
  _settings_save: STAFF,
  _update_notification_template: STAFF,
  _outbox_replay: STAFF,
  _import_create_batch: IMPORT,
  _import_save_rows: IMPORT,
  _import_decide_row: IMPORT,
  _import_move_batch: IMPORT,
  _import_commit_row: IMPORT,
  _import_fail_row: IMPORT,
  _import_rollback_batch: IMPORT,
  _import_media_declare: IMPORT,
  _import_media_discard: IMPORT,
  _import_media_mark_uploaded: IMPORT,
  _import_media_record_verification: IMPORT,
  _import_media_set_upload_id: IMPORT,
  _import_attach_media: IMPORT,
};

const WRITE = /\binsert\s+into\b|\bdelete\s+from\b|\btruncate\b|\bupdate\s+(only\s+)?[\w."]+(\s+(as\s+)?\w+)?\s+set\b|\bexecute\s+format\b/i;
const stripComments = (sql: string) => sql.replace(/--[^\n]*|\/\*[\s\S]*?\*\//g, ' ');

interface Fn {
  name: string;
  src: string;
  callable: boolean;
}

/** The names of the functions whose body writes, directly or through a function it calls. */
function writersOf(fns: Fn[]): Set<string> {
  const writers = new Set(fns.filter((f) => WRITE.test(f.src)).map((f) => f.name));
  for (let grew = true; grew; ) {
    const calls = new RegExp(`\\b(${[...writers].join('|')})\\s*\\(`);
    const more = fns.filter((f) => !writers.has(f.name) && calls.test(f.src));
    for (const f of more) writers.add(f.name);
    grew = more.length > 0;
  }
  return writers;
}

const isStub = (src: string) => /^\s*BEGIN\s+RAISE\s+EXCEPTION\s+'gone_upgrade_required';\s+END;?\s*$/i.test(src);

describe.skipIf(!hasDatabase)('functions a request can run that write', () => {
  let fns: Fn[] = [];
  let writers = new Set<string>();

  beforeAll(async () => {
    const baseline = readFileSync(
      join(resolve(import.meta.dirname, '../../../..'), 'packages/database/prisma/migrations/00000000000000_baseline/migration.sql'),
      'utf8',
    );
    const names = [...new Set([...baseline.matchAll(/^CREATE (?:OR REPLACE )?FUNCTION public\.([a-z_0-9]+)\(/gim)].map((m) => m[1]!))];
    expect(names.length).toBeGreaterThan(50);
    const rollback = new Error('rollback');
    await prisma
      .$transaction(async (tx) => {
        await tx.$executeRawUnsafe(`SET LOCAL ROLE NONE`);
        // production's ACL: no PUBLIC execute on what came with the baseline
        const signatures = await tx.$queryRawUnsafe<Array<{ sig: string }>>(
          `SELECT oid::regprocedure::text AS sig FROM pg_proc
           WHERE pronamespace = 'public'::regnamespace AND prokind = 'f' AND proname = ANY ($1::text[])`,
          names,
        );
        for (const { sig } of signatures) await tx.$executeRawUnsafe(`REVOKE EXECUTE ON FUNCTION ${sig} FROM PUBLIC`);
        const rows = await tx.$queryRawUnsafe<Fn[]>(
          `SELECT proname::text AS name, prosrc AS src,
                  (prorettype <> 'trigger'::regtype
                   AND (has_function_privilege('anon', oid, 'EXECUTE') OR has_function_privilege('authenticated', oid, 'EXECUTE'))) AS callable
           FROM pg_proc WHERE pronamespace = 'public'::regnamespace AND prokind IN ('f', 'p')`,
        );
        fns = rows.map((r) => ({ ...r, src: stripComments(r.src) }));
        throw rollback;
      })
      .catch((e) => {
        if (e !== rollback) throw e;
      });
    writers = writersOf(fns);
  });

  it('are exactly the listed ones', () => {
    const found = [...new Set(fns.filter((f) => f.callable && writers.has(f.name)).map((f) => f.name))].sort();
    expect(
      found.filter((n) => !(n in ALLOWED_WRITERS)),
      'a new write path: revoke it, or add it to ALLOWED_WRITERS with the reason it may be open',
    ).toEqual([]);
    expect(Object.keys(ALLOWED_WRITERS).filter((n) => !found.includes(n)), 'stale entries').toEqual([]);
  });

  it('every v1 RPC route that writes is a stub or on the list', () => {
    const open: string[] = [];
    for (const [name, spec] of Object.entries(RPCS)) {
      const bodies = fns.filter((f) => f.name === name);
      expect(bodies.length, `${name} has a route and no function`).toBeGreaterThan(0);
      // a GET must not write; any other verb must be a stub or a listed writer
      const fine = bodies.every((f) => isStub(f.src)) || name in ALLOWED_WRITERS || (spec.method === 'GET' && !writers.has(name));
      if (!fine) open.push(`${spec.method} ${spec.path} -> ${name}`);
    }
    expect(open).toEqual([]);
  });
});
