/**
 * dec-13 R6.3 (AUD-017): the template editor's service and its two SQL doors against a real database, as the real roles (the
 * `module-harness` pattern), every test rolled back. Needs `DATABASE_URL` pointed at a database built from the migrations.
 *
 * Proved here: only an Admin reads or writes templates (the service refuses a Moderator, Finance and a member with `forbidden`, and so does
 * each SQL door on its own); the list is every seeded row and filters by key, channel and language; a save changes the row, stamps who and
 * when, and writes one `notification_template_edited` audit row (an identical save writes nothing); each refusal of the table's guard comes
 * back as its bare code and leaves the row alone; `checkTemplateWording` raises the same code as the trigger for the same text; Reset writes
 * the code's own words; and the next notice is sent with the edited wording.
 */
import { describe, expect, it } from 'vitest';

import { hasDatabase, inWorld, type World } from '../../../__tests__/module-harness';
import { send, type SendDeps } from '../send';
import { seedRows } from '../templates';
import {
  checkTemplateWording,
  getNotificationTemplate,
  listNotificationTemplates,
  resetNotificationTemplate,
  saveNotificationTemplate,
} from '../templates-admin';

const d = describe.skipIf(!hasDatabase);

const APPROVED = { key: 'listing.approved', channel: 'in_app', locale: 'en' } as const;

async function auditOf(w: World, asProfile: string) {
  await w.asService();
  const rows = await w.rows<{ action: string; actor_id: string; old_value: { title: string; body: string }; new_value: { title: string; body: string }; note: string }>(
    `SELECT action, actor_id, old_value, new_value, note FROM audit_logs
      WHERE action = 'notification_template_edited' AND note = 'listing.approved in_app en' ORDER BY created_at, id`);
  await w.asUser(asProfile);
  return rows;
}

/** The bare code a raw SQL statement raised, or `null` when it did not raise. */
async function raised(w: World, sql: string, ...params: unknown[]): Promise<string | null> {
  const m = await w.refusal(() => w.rows(sql, ...params));
  return m === null ? null : (/Message: `([^`]*)`/.exec(m)?.[1] ?? m);
}

d('R6.3 notification templates: the Admin editor (needs DATABASE_URL)', () => {
  it('lists every seeded row with what the code ships beside it, and filters by key, channel and language', async () => {
    await inWorld(async (w) => {
      const admin = await w.profile('admin');
      const actor = await w.asUser(admin);

      const all = await listNotificationTemplates(w.tx, actor);
      expect(all).toHaveLength(seedRows().length);
      const approved = all.find((r) => r.key === 'listing.approved' && r.channel === 'in_app' && r.locale === 'en')!;
      expect(approved).toMatchObject({ is_default: true, also_push: true, variables: ['listing_title'], derived: [], updated_by_name: null });
      expect(approved.title).toBe(approved.default_title);

      // a derived placeholder is named as derived
      const rejected = all.find((r) => r.key === 'listing.rejected' && r.locale === 'en')!;
      expect(rejected.derived).toEqual(expect.arrayContaining(['reason_clause', 'note_sentence']));
      expect(rejected.variables).toEqual(expect.arrayContaining(['listing_title']));

      const orders = await listNotificationTemplates(w.tx, actor, { key: 'ORDER.' });
      expect(orders.length).toBeGreaterThan(0);
      expect(orders.every((r) => r.key.startsWith('order.'))).toBe(true);
      const emailAm = await listNotificationTemplates(w.tx, actor, { channel: 'email', locale: 'am' });
      expect(emailAm.length).toBeGreaterThan(0);
      expect(emailAm.every((r) => r.channel === 'email' && r.locale === 'am')).toBe(true);
      expect(await listNotificationTemplates(w.tx, actor, { key: 'no.such.key' })).toEqual([]);
    });
  });

  for (const role of ['moderator', 'finance', 'user'] as const) {
    it(`refuses a ${role}, in the service and in each SQL door, and changes nothing`, async () => {
      await inWorld(async (w) => {
        const who = await w.profile(role);
        const actor = await w.asUser(who);
        const edit = { ...APPROVED, title: 'Online now', body: 'Open {{listing_title}} to see it.' };

        expect(await w.refusal(() => listNotificationTemplates(w.tx, actor))).toBe('forbidden');
        expect(await w.refusal(() => getNotificationTemplate(w.tx, actor, APPROVED))).toBe('forbidden');
        expect(await w.refusal(() => saveNotificationTemplate(w.tx, actor, edit))).toBe('forbidden');
        expect(await w.refusal(() => resetNotificationTemplate(w.tx, actor, APPROVED))).toBe('forbidden');
        // the database does not trust the service
        expect(await raised(w, `SELECT * FROM public._notification_templates_admin_list()`)).toBe('forbidden');
        expect(await raised(w, `SELECT public._update_notification_template('listing.approved', 'in_app', 'en', 'Online now', 'Body {{listing_title}}')`)).toBe('forbidden');

        await w.asService();
        const row = await w.one<{ title: string; updated_by: string | null }>(
          `SELECT title, updated_by FROM notification_templates WHERE key = 'listing.approved' AND channel = 'in_app' AND locale = 'en'`);
        expect(row).toEqual({ title: 'Your listing is live', updated_by: null });
        expect(await w.rows(`SELECT 1 FROM audit_logs WHERE action = 'notification_template_edited'`)).toEqual([]);
      });
    });
  }

  it('allows an Admin, and refuses a suspended one', async () => {
    await inWorld(async (w) => {
      const admin = await w.profile('admin');
      const actor = await w.asUser(admin);
      expect((await getNotificationTemplate(w.tx, actor, APPROVED)).key).toBe('listing.approved');

      await w.asService();
      const suspended = await w.profile('admin', { status: 'suspended' });
      const s = await w.asUser(suspended);
      expect(await w.refusal(() => saveNotificationTemplate(w.tx, s, { ...APPROVED, title: 'Online now', body: 'Open {{listing_title}}.' }))).toBe('account_suspended');
    });
  });

  it('saves wording, stamps who and when, writes one audit row, and an identical save writes nothing', async () => {
    await inWorld(async (w) => {
      const admin = await w.profile('admin', { name: 'Hana Admin' });
      const actor = await w.asUser(admin);
      const before = await getNotificationTemplate(w.tx, actor, APPROVED);

      const input = { ...APPROVED, title: '  Your listing is online  ', body: 'Your listing {{listing_title}} is online. Open it to check how it appears.' };
      expect(await saveNotificationTemplate(w.tx, actor, input)).toEqual({ changed: true });

      const after = await getNotificationTemplate(w.tx, actor, APPROVED);
      expect(after).toMatchObject({ title: 'Your listing is online', body: input.body, is_default: false, updated_by_name: 'Hana Admin' });
      expect(after.default_title).toBe(before.default_title);
      expect(new Date(after.updated_at).getTime()).toBeGreaterThanOrEqual(new Date(before.updated_at).getTime());

      const audit = await auditOf(w, admin);
      expect(audit).toHaveLength(1);
      expect(audit[0]).toMatchObject({ actor_id: admin, old_value: { title: before.title, body: before.body }, new_value: { title: 'Your listing is online', body: input.body } });

      // the same words again: no write, no second audit row
      expect(await saveNotificationTemplate(w.tx, actor, input)).toEqual({ changed: false });
      expect(await auditOf(w, admin)).toHaveLength(1);
    });
  });

  it('answers a refusal of the table with its bare code and leaves the row as it was', async () => {
    await inWorld(async (w) => {
      const admin = await w.profile('admin');
      const actor = await w.asUser(admin);
      const before = await getNotificationTemplate(w.tx, actor, APPROVED);
      const save = (title: string, body = 'Open {{listing_title}} to see it.') => w.refusal(() => saveNotificationTemplate(w.tx, actor, { ...APPROVED, title, body }));

      expect(await save('Live', 'About {{nonsense}}')).toBe('template_variable_unknown');
      expect(await save('Live', 'About {{listing_title}')).toBe('template_variable_malformed');
      expect(await save('Live!')).toBe('template_copy_rule');
      expect(await save('Live \u{1F389}')).toBe('template_copy_rule');
      expect(await save('   ')).toBe('template_title_required');
      expect(await save('Live', '')).toBe('template_body_required');
      expect(await save('x'.repeat(201))).toBe('template_title_too_long');
      expect(await save('Live', 'y'.repeat(2001))).toBe('template_body_too_long');
      expect(await w.refusal(() => saveNotificationTemplate(w.tx, actor, { key: 'listing.nope', channel: 'in_app', locale: 'en', title: 'a', body: 'b' }))).toBe('template_not_found');
      expect(await w.refusal(() => saveNotificationTemplate(w.tx, actor, { key: 'listing.approved', channel: 'email', locale: 'am', title: 'a', body: 'b' }))).toBe('template_not_found');

      const after = await getNotificationTemplate(w.tx, actor, APPROVED);
      expect(after).toMatchObject({ title: before.title, body: before.body });
      expect(await auditOf(w, admin)).toEqual([]);
    });
  });

  it('checkTemplateWording raises the same code as the table for the same text, and names the placeholder', async () => {
    await inWorld(async (w) => {
      const admin = await w.profile('admin');
      const actor = await w.asUser(admin);
      const row = await getNotificationTemplate(w.tx, actor, APPROVED);
      const cases: Array<[title: string, body: string]> = [
        ['Live', 'About {{nonsense}}'],
        ['{{other}} is live', 'About {{listing_title}}'],
        ['Live', 'About {{listing_title}'],
        ['Live', 'About {{ listing_title }}'],
        ['Live', 'About {{LISTING_TITLE}}'],
        ['Live!', 'Body'],
        ['Live', 'Body！'],
        ['Live \u{1F389}', 'Body'],
        ['Live \u2705', 'Body'],
        ['Live', 'About {{nonsense}}!'],
        ['Live', 'About {{listing_title}'.concat('!')],
        ['Fine title', 'Open {{listing_title}} to see it.'],
      ];
      for (const [title, body] of cases) {
        const door = await raised(w, `SELECT public._update_notification_template('listing.approved', 'in_app', 'en', $1, $2)`, title, body);
        const problems = checkTemplateWording(row.variables, { title, body });
        expect(problems[0]?.code ?? null, JSON.stringify([title, body])).toBe(door);
      }
      expect(checkTemplateWording(row.variables, { title: '{{x}} {{x}}', body: 'a {{y}} b' })).toEqual([
        { field: 'title', code: 'template_variable_unknown', detail: 'x' },
        { field: 'body', code: 'template_variable_unknown', detail: 'y' },
      ]);
    });
  });

  it('Reset writes the code\'s own words back, audits it, and does nothing for a row that already says them', async () => {
    await inWorld(async (w) => {
      const admin = await w.profile('admin');
      const actor = await w.asUser(admin);
      const fresh = await getNotificationTemplate(w.tx, actor, APPROVED);

      expect(await resetNotificationTemplate(w.tx, actor, APPROVED)).toEqual({ changed: false });
      expect(await auditOf(w, admin)).toEqual([]);

      await saveNotificationTemplate(w.tx, actor, { ...APPROVED, title: 'Online now', body: 'Open {{listing_title}} to see it.' });
      expect((await getNotificationTemplate(w.tx, actor, APPROVED)).is_default).toBe(false);

      expect(await resetNotificationTemplate(w.tx, actor, APPROVED)).toEqual({ changed: true });
      const reset = await getNotificationTemplate(w.tx, actor, APPROVED);
      expect(reset).toMatchObject({ title: fresh.title, body: fresh.body, is_default: true });
      const audit = await auditOf(w, admin);
      expect(audit).toHaveLength(2);
      // both rows share the transaction's timestamp, so find the reset by its content
      expect(audit.map((a) => a.new_value)).toContainEqual({ title: fresh.title, body: fresh.body });
    });
  });

  it('the next notice is sent with the edited wording, and with the code\'s again after a Reset', async () => {
    await inWorld(async (w) => {
      const admin = await w.profile('admin');
      const actor = await w.asUser(admin);
      await saveNotificationTemplate(w.tx, actor, { ...APPROVED, title: 'Online now', body: 'Open {{listing_title}} to see it.' });

      await w.asService();
      const me = await w.profile();
      const pushed: Array<{ title: string; body: string }> = [];
      const deps: SendDeps = {
        db: w.tx as never,
        push: async (_ids, m) => void pushed.push({ title: m.title, body: m.body }),
        email: async () => ({ messageId: 'm' }),
        origin: () => 'https://gezalink.test',
      };
      const vars = { listing_title: '2-bed apartment, Bole' };
      await send(deps, 'listing.approved', me, vars, { entityId: crypto.randomUUID() });
      expect((await w.one<{ title: string; body: string }>(`SELECT title, body FROM in_app_notifications WHERE recipient_id = $1::uuid`, me))).toEqual({
        title: 'Online now',
        body: 'Open 2-bed apartment, Bole to see it.',
      });
      expect(pushed[0]).toEqual({ title: 'Online now', body: 'Open 2-bed apartment, Bole to see it.' });

      await w.asUser(admin);
      await resetNotificationTemplate(w.tx, actor, APPROVED);
      await w.asService();
      const other = await w.profile();
      await send(deps, 'listing.approved', other, vars, { entityId: crypto.randomUUID() });
      expect((await w.one<{ title: string }>(`SELECT title FROM in_app_notifications WHERE recipient_id = $1::uuid`, other)).title).toBe('Your listing is live');
    });
  });
});
