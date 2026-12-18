/**
 * dec-13 R6.3: the template editor's pure parts. The sample variables must satisfy every key's schema (or the preview of that key would
 * throw), the default wording of every key must be clean under the editor's own check (so "Reset" can never write a refusal), and the
 * preview renders like `send.ts` (`renderTemplate`) and says what is wrong instead of throwing.
 */
import { describe, expect, it } from 'vitest';

import { NOTIFICATION_KEYS, NOTIFICATION_LOCALES, notificationSchema, notificationVariables, renderTemplate, describeNotification } from '../templates';
import { checkTemplateWording, previewNotificationTemplate, sampleVariables } from '../templates-admin';
import type { Actor } from '../../../core/permissions';

const ADMIN = { id: 'a', role: 'admin', status: 'active' } as unknown as Actor;
const MODERATOR = { id: 'm', role: 'moderator', status: 'active' } as unknown as Actor;

describe('sample variables', () => {
  it.each(NOTIFICATION_KEYS)('%s: the sample fits the schema and renders both languages with the default words', (key) => {
    const vars = sampleVariables(key);
    expect(notificationSchema(key).safeParse(vars).success, JSON.stringify(vars)).toBe(true);
    for (const locale of NOTIFICATION_LOCALES) {
      const out = renderTemplate(key, locale, vars, 'entity', describeNotification(key).copy[locale]);
      expect(out.title).not.toMatch(/\{\{|\}\}/);
      expect(out.body).not.toMatch(/\{\{|\}\}/);
    }
  });
});

describe('the code default wording passes the editor check', () => {
  it.each(NOTIFICATION_KEYS)('%s', (key) => {
    for (const locale of NOTIFICATION_LOCALES) {
      const copy = describeNotification(key).copy[locale];
      expect(checkTemplateWording(notificationVariables(key), copy), `${key} ${locale}`).toEqual([]);
    }
  });
});

describe('checkTemplateWording', () => {
  const vars = ['listing_title', 'reason_clause'];
  const check = (title: string, body: string) => checkTemplateWording(vars, { title, body });

  it('accepts declared placeholders and Amharic text', () => {
    expect(check('Your listing is live', 'Open {{listing_title}}.')).toEqual([]);
    expect(check('ዝርዝርዎ ተጀምሯል', '{{listing_title}} ተጀምሯል።')).toEqual([]);
  });

  it('names every undeclared placeholder once, in the field it is in', () => {
    expect(check('{{a}} {{a}}', '{{listing_title}} {{b}} {{c}}')).toEqual([
      { field: 'title', code: 'template_variable_unknown', detail: 'a' },
      { field: 'body', code: 'template_variable_unknown', detail: 'b' },
      { field: 'body', code: 'template_variable_unknown', detail: 'c' },
    ]);
  });

  it('flags half-written placeholders, exclamation marks (both widths) and emoji', () => {
    expect(check('x', 'a {{listing_title}').map((p) => p.code)).toEqual(['template_variable_malformed']);
    expect(check('x', 'a {{ listing_title }}').map((p) => p.code)).toEqual(['template_variable_malformed']);
    expect(check('Hi!', 'x')).toEqual([{ field: 'title', code: 'template_copy_rule' }]);
    expect(check('x', 'Hi！')).toEqual([{ field: 'body', code: 'template_copy_rule' }]);
    expect(check('x', 'Done \u{1F389}').map((p) => p.code)).toEqual(['template_copy_rule']);
    expect(check('x', 'Done \u2705').map((p) => p.code)).toEqual(['template_copy_rule']);
  });

  it('counts characters, not UTF-16 units, and trims for emptiness', () => {
    expect(check('  ', 'x').map((p) => p.code)).toEqual(['template_title_required']);
    expect(check('x', '').map((p) => p.code)).toEqual(['template_body_required']);
    expect(check('x'.repeat(201), 'x').map((p) => p.code)).toEqual(['template_title_too_long']);
    expect(check('x', '\u{1F600}'.repeat(10)).map((p) => p.code)).toEqual(['template_copy_rule']);
  });

  it('orders the problems like the table raises them', () => {
    const codes = check('Hi!', 'x {{nope}} {{broken}').map((p) => p.code);
    expect(codes).toEqual(['template_variable_unknown', 'template_variable_malformed', 'template_copy_rule']);
  });
});

describe('previewNotificationTemplate', () => {
  const address = { key: 'listing.approved', channel: 'in_app', locale: 'en' } as const;
  const tx = null as never;

  it('renders the draft over sample values with the sender\'s own renderer', async () => {
    const p = await previewNotificationTemplate(tx, ADMIN, { ...address, title: 'Live now', body: '{{listing_title}} is online.' });
    expect(p.problems).toEqual([]);
    expect(p.rendered).toMatchObject({ title: 'Live now', body: 'Two-bedroom apartment in Bole is online.' });
    expect(p.rendered?.deep_link).toMatch(/^\//);
  });

  it('fills a derived placeholder in the chosen language', async () => {
    const p = await previewNotificationTemplate(tx, ADMIN, { key: 'listing.rejected', channel: 'in_app', locale: 'am', title: 'x', body: '{{listing_title}} {{reason_clause}}' });
    expect(p.rendered?.body).toMatch(/[\u1200-\u137F]/);
  });

  it('says what is wrong instead of rendering when a placeholder is not declared', async () => {
    const p = await previewNotificationTemplate(tx, ADMIN, { ...address, title: 'x', body: 'About {{nonsense}}' });
    expect(p.rendered).toBeNull();
    expect(p.problems).toEqual([{ field: 'body', code: 'template_variable_unknown', detail: 'nonsense' }]);
  });

  it('still renders, with the problem listed, when only a copy rule is broken', async () => {
    const p = await previewNotificationTemplate(tx, ADMIN, { ...address, title: 'Live!', body: 'x' });
    expect(p.rendered?.title).toBe('Live!');
    expect(p.problems.map((x) => x.code)).toEqual(['template_copy_rule']);
  });

  it('refuses anyone but an Admin, and a key that does not exist', async () => {
    await expect(previewNotificationTemplate(tx, MODERATOR, { ...address, title: 'x', body: 'y' })).rejects.toMatchObject({ name: 'PermissionDeniedError' });
    await expect(previewNotificationTemplate(tx, ADMIN, { ...address, key: 'nope.key', title: 'x', body: 'y' })).rejects.toMatchObject({ code: 'template_not_found' });
  });
});
