/**
 * `notifications` — the template editor's service (dec-13 R6.3, AUD-017).
 *
 * An Admin edits the WORDING of a notice (the title and the body of one key, channel and language) at `/admin/notifications/templates`.
 * `notification_templates` is closed to every application role, so the way in is a pair of Admin-only SQL doors: the read
 * `_notification_templates_admin_list` (migration `20261225100000_v2_notification_templates_admin_list`) and the write
 * `_update_notification_template` (S5.5, audited as `notification_template_edited`). The table's guard trigger is the authority on what a row
 * may say; `checkTemplateWording` below says the same thing in TypeScript so the form can show WHICH placeholder is wrong while the Admin
 * types, and the door still refuses anything it lets through (a DB test holds the two equal).
 *
 * Authorization is `settings.manage` (Admin only) for every function here, the read and the writes alike: no new matrix key, as for the
 * flag console and the parked-jobs console (`permission-matrix.md`, note 22). The doors repeat `_require_staff(admin)`.
 *
 * The preview is rendered by `renderTemplate`, the function `send.ts` renders with, over sample variables built from the key's own zod
 * schema, so what the Admin sees is what the recipient will get, except for the sample values. A placeholder is a validated variable or a
 * value the code derives in the recipient's language (`{{reason_clause}}`); the editor never changes the code that fills them.
 *
 * Out of scope on purpose: new keys, channels or variables (a migration), and the links and category of a row (the trigger refuses them).
 */

import { z } from 'zod';

import { DomainError } from '../../core/errors';
import { assertCan, type Actor } from '../../core/permissions';
import type { Tx } from '../../core/tx';
import { door } from './plumbing';
import {
  describeNotification,
  isNotificationKey,
  isNotificationLocale,
  notificationChannels,
  notificationSchema,
  notificationVariables,
  renderTemplate,
  type NotificationChannel,
  type NotificationKey,
  type NotificationLocale,
} from './templates';

// ---------------------------------------------------------------------------------------------
// Wording rules (the table's check constraints and its guard trigger, in TypeScript)
// ---------------------------------------------------------------------------------------------

export const TEMPLATE_TITLE_MAX = 200;
export const TEMPLATE_BODY_MAX = 2000;

export type TemplateField = 'title' | 'body';

/** Every code a wording problem can have: the trigger's own three, and the table's length and emptiness checks. */
export type TemplateProblemCode =
  | 'template_variable_unknown'
  | 'template_variable_malformed'
  | 'template_copy_rule'
  | 'template_title_required'
  | 'template_title_too_long'
  | 'template_body_required'
  | 'template_body_too_long';

export interface TemplateProblem {
  field: TemplateField;
  code: TemplateProblemCode;
  /** The placeholder name for `template_variable_unknown`. */
  detail?: string;
}

const PLACEHOLDER = /\{\{([a-z0-9_]+)\}\}/g;
const NO_EXCLAMATION = /[!！]/;
const NO_EMOJI = /[\u2600-\u27BF]|[\u{1F000}-\u{1FAFF}]/u;

const length = (value: string): number => [...value].length;

/**
 * What the table would refuse about this wording, for a key whose declared placeholders are `variables`. Ordered like the trigger raises
 * them (an unknown placeholder, then a half-written one, then the copy rules), so `problems[0].code` is the code the door would return;
 * the length checks come first because the CHECK constraints run before the trigger.
 */
export function checkTemplateWording(variables: readonly string[], wording: { title: string; body: string }): TemplateProblem[] {
  const problems: TemplateProblem[] = [];
  if (wording.title.trim() === '') problems.push({ field: 'title', code: 'template_title_required' });
  else if (length(wording.title) > TEMPLATE_TITLE_MAX) problems.push({ field: 'title', code: 'template_title_too_long' });
  if (wording.body.trim() === '') problems.push({ field: 'body', code: 'template_body_required' });
  else if (length(wording.body) > TEMPLATE_BODY_MAX) problems.push({ field: 'body', code: 'template_body_too_long' });

  const fields: TemplateField[] = ['title', 'body'];
  for (const field of fields) {
    const seen = new Set<string>();
    for (const m of wording[field].matchAll(PLACEHOLDER)) {
      if (!variables.includes(m[1]) && !seen.has(m[1])) {
        seen.add(m[1]);
        problems.push({ field, code: 'template_variable_unknown', detail: m[1] });
      }
    }
  }
  for (const field of fields) {
    const rest = wording[field].replace(PLACEHOLDER, '');
    if (rest.includes('{{') || rest.includes('}}')) problems.push({ field, code: 'template_variable_malformed' });
  }
  for (const field of fields) {
    if (NO_EXCLAMATION.test(wording[field]) || NO_EMOJI.test(wording[field])) problems.push({ field, code: 'template_copy_rule' });
  }
  const rank = (p: TemplateProblem): number =>
    p.code.endsWith('_required') || p.code.endsWith('_too_long') ? 0 : p.code === 'template_variable_unknown' ? 1 : p.code === 'template_variable_malformed' ? 2 : 3;
  return problems.sort((a, b) => rank(a) - rank(b));
}

// ---------------------------------------------------------------------------------------------
// Sample variables (for the preview)
// ---------------------------------------------------------------------------------------------

/** What a variable of this name looks like in a real notice. A name not here gets a labelled placeholder value. */
const SAMPLE_BY_NAME: Record<string, () => unknown> = {
  listing_title: () => 'Two-bedroom apartment in Bole',
  sender_name: () => 'Abel T.',
  counterpart_name: () => 'Abel T.',
  reference: () => 'K7M2QX',
  search_name: () => 'Bole apartments',
  reason: () => 'Repeated reports of misleading listings',
  note: () => 'Please add a clearer photo of the living room',
  preview: () => 'Is the apartment still available?',
  reason_code: () => 'amount_mismatch',
  starts_at: () => new Date(Date.now() + 3 * 86_400_000).toISOString(),
  expires_at: () => new Date(Date.now() + 2 * 86_400_000).toISOString(),
  amount: () => 12000,
  days: () => 3,
  grace_days: () => 7,
  paused: () => 2,
  count: () => 4,
  total: () => 5,
  unread_count: () => 2,
  photo: () => false,
};

function sampleFor(name: string, type: z.ZodTypeAny): unknown {
  if (type instanceof z.ZodOptional || type instanceof z.ZodNullable) return sampleFor(name, type.unwrap() as z.ZodTypeAny);
  if (type instanceof z.ZodEnum) return (type.options as readonly string[])[0];
  if (type instanceof z.ZodUnion) return sampleFor(name, (type.options as z.ZodTypeAny[])[0]);
  if (type instanceof z.ZodArray) return [sampleFor(`${name}_item`, type.element as z.ZodTypeAny)];
  if (type instanceof z.ZodObject) {
    return Object.fromEntries(Object.entries(type.shape as Record<string, z.ZodTypeAny>).map(([n, t]) => [n, sampleFor(n, t)]));
  }
  const named = SAMPLE_BY_NAME[name];
  if (named) return named();
  if (type instanceof z.ZodString) return `Sample ${name.replace(/_/g, ' ')}`;
  if (type instanceof z.ZodNumber) return 3;
  if (type instanceof z.ZodBoolean) return false;
  throw new Error(`notifications: no sample for variable ${name}`);
}

/** Sample values that satisfy the key's schema, so `renderTemplate` accepts them. */
export function sampleVariables(key: NotificationKey): Record<string, unknown> {
  return sampleFor(key, notificationSchema(key)) as Record<string, unknown>;
}

/** The sample entity id: it appears in the deep link of the preview, and nowhere else. */
const SAMPLE_ENTITY_ID = '00000000-0000-4000-8000-000000000000';

// ---------------------------------------------------------------------------------------------
// Reads
// ---------------------------------------------------------------------------------------------

export interface NotificationTemplateRow {
  key: NotificationKey;
  channel: NotificationChannel;
  locale: NotificationLocale;
  category: string;
  title: string;
  body: string;
  /** What the code ships for this key and language; `reset` writes it. */
  default_title: string;
  default_body: string;
  /** The stored wording is the code's default. */
  is_default: boolean;
  /** Every placeholder the row may name (the table's `variables`). */
  variables: string[];
  /** The ones the code derives in the recipient's language, rather than takes from the notice's own data. */
  derived: string[];
  /** The row also serves the push of the same key (an `in_app` row of a key that goes out on push). */
  also_push: boolean;
  updated_at: string;
  updated_by_name: string | null;
}

export interface TemplateFilter {
  /** A substring of the key. */
  key?: string;
  channel?: NotificationChannel;
  locale?: NotificationLocale;
}

interface DbRow {
  key: string;
  channel: string;
  locale: string;
  category: string;
  title: string;
  body: string;
  variables: string[];
  updated_at: Date;
  updated_by_name: string | null;
}

function shape(r: DbRow): NotificationTemplateRow | null {
  // A row whose key the code no longer knows (a retired key) cannot be edited or reset, so the page does not offer it.
  if (!isNotificationKey(r.key) || !isNotificationLocale(r.locale)) return null;
  const d = describeNotification(r.key);
  const plain = new Set(Object.keys((notificationSchema(r.key) as z.ZodObject<z.ZodRawShape>).shape));
  const channel = r.channel as NotificationChannel;
  return {
    key: r.key,
    channel,
    locale: r.locale,
    category: r.category,
    title: r.title,
    body: r.body,
    default_title: d.copy[r.locale].title,
    default_body: d.copy[r.locale].body,
    is_default: r.title === d.copy[r.locale].title && r.body === d.copy[r.locale].body,
    variables: r.variables,
    derived: r.variables.filter((v) => !plain.has(v)),
    also_push: channel === 'in_app' && notificationChannels(r.key).includes('push'),
    updated_at: new Date(r.updated_at).toISOString(),
    updated_by_name: r.updated_by_name,
  };
}

const CHANNELS: readonly string[] = ['in_app', 'push', 'email'];

function cleanFilter(filter: TemplateFilter): { key: string | null; channel: string | null; locale: string | null } {
  const key = (filter.key ?? '').trim().slice(0, 80);
  if (filter.channel && !CHANNELS.includes(filter.channel)) throw new DomainError('invalid_input', { detail: 'channel' });
  if (filter.locale && !isNotificationLocale(filter.locale)) throw new DomainError('invalid_input', { detail: 'locale' });
  return { key: key || null, channel: filter.channel || null, locale: filter.locale || null };
}

/** Every template row, filtered by a substring of the key, a channel and a language, with what the code ships beside it. */
export async function listNotificationTemplates(tx: Tx, actor: Actor, filter: TemplateFilter = {}): Promise<NotificationTemplateRow[]> {
  assertCan(actor, 'settings.manage');
  const f = cleanFilter(filter);
  const rows = await tx.$queryRaw<DbRow[]>`SELECT * FROM public._notification_templates_admin_list(${f.key}::text, ${f.channel}::text, ${f.locale}::text)`;
  return rows.flatMap((r) => shape(r) ?? []);
}

export interface TemplateAddress {
  key: string;
  channel: NotificationChannel;
  locale: NotificationLocale;
}

async function readOne(tx: Tx, input: TemplateAddress): Promise<NotificationTemplateRow> {
  if (!isNotificationKey(input.key)) throw new DomainError('template_not_found');
  const rows = await tx.$queryRaw<DbRow[]>`SELECT * FROM public._notification_templates_admin_list(${input.key}::text, ${input.channel}::text, ${input.locale}::text)`;
  // the filter on the key is a substring (`order.reminder` also matches a longer key): the row is the exact one
  const row = rows.map(shape).find((r) => r && r.key === input.key && r.channel === input.channel && r.locale === input.locale);
  if (!row) throw new DomainError('template_not_found');
  return row;
}

/** One row, for the edit form. `template_not_found` for an address no row has. */
export async function getNotificationTemplate(tx: Tx, actor: Actor, input: TemplateAddress): Promise<NotificationTemplateRow> {
  assertCan(actor, 'settings.manage');
  return readOne(tx, input);
}

// ---------------------------------------------------------------------------------------------
// Preview
// ---------------------------------------------------------------------------------------------

export interface TemplatePreview {
  /** The wording as the recipient would get it, with sample values; `null` while the wording has a problem the renderer cannot fill. */
  rendered: { title: string; body: string; deep_link: string; web_path: string } | null;
  /** What the table would refuse, with the placeholder named. Empty when the wording can be saved. */
  problems: TemplateProblem[];
}

export interface PreviewInput extends TemplateAddress {
  title: string;
  body: string;
}

/**
 * Render the draft wording with `renderTemplate`, the function the sender uses, over sample variables. It reads nothing: the placeholders a
 * key declares are the code's (`notificationVariables`), which the table was seeded from.
 */
export async function previewNotificationTemplate(_tx: Tx, actor: Actor, input: PreviewInput): Promise<TemplatePreview> {
  assertCan(actor, 'settings.manage');
  if (!isNotificationKey(input.key)) throw new DomainError('template_not_found');
  if (!isNotificationLocale(input.locale)) throw new DomainError('invalid_input', { detail: 'locale' });
  const title = String(input.title ?? '');
  const body = String(input.body ?? '');
  const problems = checkTemplateWording(notificationVariables(input.key), { title, body });
  // an unfillable wording (an unknown or half-written placeholder) has nothing to show; the others still render
  if (problems.some((p) => p.code === 'template_variable_unknown' || p.code === 'template_variable_malformed')) return { rendered: null, problems };
  const out = renderTemplate(input.key, input.locale, sampleVariables(input.key), SAMPLE_ENTITY_ID, { title, body });
  return { rendered: { title: out.title, body: out.body, deep_link: out.deep_link, web_path: out.web_path }, problems };
}

// ---------------------------------------------------------------------------------------------
// Writes
// ---------------------------------------------------------------------------------------------

export interface SaveTemplateInput extends TemplateAddress {
  title: string;
  body: string;
}

async function write(tx: Tx, row: NotificationTemplateRow, title: string, body: string): Promise<void> {
  await door(tx, () => tx.$queryRaw`SELECT public._update_notification_template(${row.key}, ${row.channel}, ${row.locale}, ${title}, ${body}) AS ok`);
}

/**
 * Save new wording. `changed: false` when it equals what is stored (no audit row for nothing). A refusal is the bare code of the table's
 * guard: `template_variable_unknown`, `template_variable_malformed`, `template_copy_rule`, or the length and emptiness codes of
 * `checkTemplateWording`; `template_not_found` for an address no row has.
 */
export async function saveNotificationTemplate(tx: Tx, actor: Actor, input: SaveTemplateInput): Promise<{ changed: boolean }> {
  assertCan(actor, 'settings.manage');
  const row = await readOne(tx, input);
  const title = String(input.title ?? '').trim();
  const body = String(input.body ?? '').trim();
  const problems = checkTemplateWording(row.variables, { title, body });
  if (problems.length > 0) throw new DomainError(problems[0].code, { detail: problems[0].detail });
  if (title === row.title && body === row.body) return { changed: false };
  await write(tx, row, title, body);
  return { changed: true };
}

/** Put the code's own words back (the seed's text for this key and language). `changed: false` when the row already says them. */
export async function resetNotificationTemplate(tx: Tx, actor: Actor, input: TemplateAddress): Promise<{ changed: boolean }> {
  assertCan(actor, 'settings.manage');
  const row = await readOne(tx, input);
  if (row.is_default) return { changed: false };
  await write(tx, row, row.default_title, row.default_body);
  return { changed: true };
}
