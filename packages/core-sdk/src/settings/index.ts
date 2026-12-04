/**
 * The operating settings of `system_configuration` as data: which setting exists, which group it sits in, what it accepts (v2 S6.1).
 *
 * `/admin/settings` renders from this list, the Server Action validates against it, and the SQL door `_settings_save` is the backstop
 * (a whitelist of the same keys, then the table's CHECK constraints). The bounds mirror those constraints; `settings.db.test.ts` pins
 * the two together.
 *
 * Pure and dependency free: no Next, no Prisma, so a client component can run the same validation before the round trip.
 *
 * A setting here is a COLUMN of the table. Adding one means a migration (the column and its CHECK), a line in the door's whitelist and a
 * field below; `settings-registry.test.ts` fails if a column of the Prisma model is neither a field here nor listed as not editable.
 */

export type SettingGroupId = 'billing' | 'moderation' | 'offers' | 'rate_limits' | 'badges' | 'contact';

export interface SettingGroup {
  id: SettingGroupId;
  label: string;
  description: string;
}

export const SETTING_GROUPS: readonly SettingGroup[] = [
  { id: 'billing', label: 'Billing and boosts', description: 'Whether fees are charged, the VAT rate, and how many Premium and Featured places there are.' },
  { id: 'moderation', label: 'Moderation', description: 'How many auto-published listings a moderator spot-checks, and the words the automatic text check looks for.' },
  { id: 'offers', label: 'Offers', description: 'How many times each side may counter, and how long an offer waits for an answer.' },
  { id: 'rate_limits', label: 'Rate limits', description: 'Limits on what one member may do in a day.' },
  { id: 'badges', label: 'Badges', description: 'What a lister must achieve to earn the "Responds quickly" badge.' },
  { id: 'contact', label: 'Company contact', description: 'The support phone, WhatsApp and Telegram shown to members.' },
];

export type SettingKind = 'int' | 'decimal' | 'boolean' | 'words' | 'text' | 'phone';

export interface SettingField {
  key: string;
  group: SettingGroupId;
  kind: SettingKind;
  label: string;
  help: string;
  /** `int` and `decimal`: inclusive bounds, as the table's CHECK constraint. */
  min?: number;
  max?: number;
  /** `decimal`: the most decimal places the column stores (a value with more is refused, not silently rounded). */
  decimals?: number;
  /** `text` and `phone`: the longest accepted. */
  maxLength?: number;
  /** A change needs a written reason, which is kept with the version (the SQL door refuses it without one). */
  requiresReason?: boolean;
  /** `decimal`: how a percentage is shown, e.g. `0.15` as 15 %. */
  asPercent?: boolean;
}

export const WORD_LIST_MAX_ENTRIES = 200;
export const WORD_LIST_MAX_LENGTH = 80;
export const CONTACT_MAX_LENGTH = 200;
export const SETTINGS_NOTE_MAX_LENGTH = 500;

export const SETTING_FIELDS: readonly SettingField[] = [
  // billing
  {
    key: 'billing_enforce', group: 'billing', kind: 'boolean', requiresReason: true,
    label: 'Charge listing fees',
    help: 'Off, every listing submitted is given a free slot (the free launch window). On, a listing with no slot in stock waits in "pending payment" until its fee is confirmed. Turning this on starts charging every lister.',
  },
  {
    key: 'free_window_duration_days', group: 'billing', kind: 'int', min: 1, max: 365,
    label: 'Free-window listing duration (days)',
    help: 'While fees are not charged, a listing is given a free slot this long and goes live for this many days once approved. It has no effect once fees are charged.',
  },
  {
    key: 'vat_rate', group: 'billing', kind: 'decimal', min: 0, max: 1, decimals: 4, asPercent: true,
    label: 'VAT rate (0 to 1)',
    help: 'Catalog prices include VAT; this is the rate a quote takes out of them. 0.15 is 15%. Each invoice keeps the rate it was issued at.',
  },
  {
    key: 'premium_slots_per_page', group: 'billing', kind: 'int', min: 1, max: 10,
    label: 'Premium places per search page',
    help: 'How many listings with a live Premium boost fill the labelled strip at the top of a search. They rotate every hour.',
  },
  {
    key: 'featured_slots_per_city', group: 'billing', kind: 'int', min: 1, max: 20,
    label: 'Featured places per city',
    help: 'How many Featured listings a city carousel shows at a time. A city can run three times this many Featured boosts at once; a boost bought when it is full starts on the first date with room.',
  },
  // moderation
  {
    key: 'spot_check_rate', group: 'moderation', kind: 'decimal', min: 0, max: 1, decimals: 3, asPercent: true,
    label: 'Spot-check rate (0 to 1)',
    help: 'The share of auto-published listings that a moderator reviews afterwards. 0.2 is one in five; 0 turns the sampling off.',
  },
  {
    key: 'banned_words_en', group: 'moderation', kind: 'words',
    label: 'Banned words and phrases, English',
    help: 'One per line. A listing whose title or description contains one fails the automatic check. English is matched on word boundaries, in any letter case.',
  },
  {
    key: 'banned_words_am', group: 'moderation', kind: 'words',
    label: 'Banned words and phrases, Amharic',
    help: 'One per line. Amharic is matched anywhere inside a word.',
  },
  {
    key: 'flagged_words_en', group: 'moderation', kind: 'words',
    label: 'Flagged words and phrases, English',
    help: 'One per line. A hit is a warning for the moderator, not a failure.',
  },
  {
    key: 'flagged_words_am', group: 'moderation', kind: 'words',
    label: 'Flagged words and phrases, Amharic',
    help: 'One per line. A hit is a warning for the moderator, not a failure.',
  },
  // offers
  {
    key: 'offer_counter_cap', group: 'offers', kind: 'int', min: 1, max: 50,
    label: 'Counter-offers per side',
    help: 'How many times the seeker, and separately the lister, may counter one offer before it must be accepted, declined or left to expire.',
  },
  {
    key: 'offer_response_hours', group: 'offers', kind: 'int', min: 1, max: 720,
    label: 'Offer response time (hours)',
    help: "How long an open offer waits for the other side's move. After this the offer expires and both sides are told in the thread.",
  },
  // rate limits
  {
    key: 'reveal_daily_limit', group: 'rate_limits', kind: 'int', min: 1, max: 1000,
    label: 'Phone reveals per member per day',
    help: 'How many different listings one signed-in, phone-verified member may "Show phone" on in 24 hours. Asking again for a number already shown today is free. Past the limit they are told to try tomorrow.',
  },
  // badges
  {
    key: 'badge_fast_reply_hours', group: 'badges', kind: 'decimal', min: 0.01, max: 168, decimals: 2,
    label: 'Fast reply: median hours',
    help: 'A lister whose median time to a first reply is at most this many hours earns "Responds quickly". Recomputed daily.',
  },
  {
    key: 'badge_fast_reply_min_threads', group: 'badges', kind: 'int', min: 1, max: 1000,
    label: 'Fast reply: conversations needed',
    help: 'A lister needs at least this many conversations in the last 30 days before the badge is considered.',
  },
  // contact
  {
    key: 'call_center_phone', group: 'contact', kind: 'phone', maxLength: 20,
    label: 'Support phone number',
    help: 'The number members dial via "Call Gezalink". Leave blank to use the app fallback.',
  },
  {
    key: 'company_whatsapp', group: 'contact', kind: 'text', maxLength: CONTACT_MAX_LENGTH,
    label: 'Company WhatsApp',
    help: 'A number or a link, for example +251911234567 or wa.me/251911234567.',
  },
  {
    key: 'company_telegram', group: 'contact', kind: 'text', maxLength: CONTACT_MAX_LENGTH,
    label: 'Company Telegram',
    help: 'A username or a link, for example @gezalink or t.me/gezalink.',
  },
];

export const SETTING_KEYS: readonly string[] = SETTING_FIELDS.map((f) => f.key);

/**
 * Columns of `system_configuration` that are NOT settings an Admin edits: the version's identity and stamps, and two columns no screen
 * edits (the retired v1 Featured cap, and the display-only support hours). `settings-registry.test.ts` reads the Prisma model against
 * this list and the fields above.
 */
export const SETTINGS_NOT_EDITABLE = ['id', 'created_by_id', 'created_at', 'updated_at', 'boost_cap_per_subcity', 'call_center_working_hours'] as const;

export type SettingValue = number | boolean | string | string[] | null;
export type SettingsValues = Record<string, SettingValue>;

export function settingField(key: string): SettingField | undefined {
  return SETTING_FIELDS.find((f) => f.key === key);
}

export function fieldsOf(group: SettingGroupId): SettingField[] {
  return SETTING_FIELDS.filter((f) => f.group === group);
}

/** A list typed one entry per line: trimmed, blank lines dropped, repeats (any letter case) dropped keeping the first. */
export function normalizeWordList(input: readonly string[] | string): string[] {
  const lines = typeof input === 'string' ? input.split(/\r?\n/) : input;
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of lines) {
    const word = String(raw).replace(/\s+/g, ' ').trim();
    if (word === '') continue;
    const key = word.normalize('NFKC').toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(word);
  }
  return out;
}

const PHONE_PATTERN = /^\+?[0-9][0-9\s-]{6,17}$/;
// eslint-disable-next-line no-control-regex
const CONTROL_CHARS = /[\u0000-\u001f\u007f]/;

function decimalsOf(n: number): number {
  const s = String(n);
  if (s.includes('e')) return 99;
  const dot = s.indexOf('.');
  return dot === -1 ? 0 : s.length - dot - 1;
}

export type FieldCheck = { ok: true; value: SettingValue } | { ok: false; error: string };

/** One value against its field: the value to save, or a sentence saying what is wrong. */
export function validateSetting(field: SettingField, raw: unknown): FieldCheck {
  const bad = (error: string): FieldCheck => ({ ok: false, error });
  switch (field.kind) {
    case 'boolean':
      return typeof raw === 'boolean' ? { ok: true, value: raw } : bad(`${field.label} must be on or off.`);
    case 'int':
    case 'decimal': {
      const whole = field.kind === 'int';
      const expected = `${whole ? 'a whole number' : 'a number'} between ${field.min} and ${field.max}`;
      if (typeof raw !== 'number' || !Number.isFinite(raw)) return bad(`${field.label} must be ${expected}.`);
      if (whole && !Number.isInteger(raw)) return bad(`${field.label} must be ${expected}.`);
      if (field.min !== undefined && raw < field.min) return bad(`${field.label} must be ${expected}.`);
      if (field.max !== undefined && raw > field.max) return bad(`${field.label} must be ${expected}.`);
      if (!whole && field.decimals !== undefined && decimalsOf(raw) > field.decimals) {
        return bad(`${field.label} can have at most ${field.decimals} decimal places.`);
      }
      return { ok: true, value: raw };
    }
    case 'words': {
      if (!Array.isArray(raw) || raw.some((w) => typeof w !== 'string')) return bad(`${field.label} must be a list of words.`);
      const list = normalizeWordList(raw as string[]);
      if (list.length > WORD_LIST_MAX_ENTRIES) return bad(`${field.label} can have at most ${WORD_LIST_MAX_ENTRIES} entries.`);
      const long = list.find((w) => w.length > WORD_LIST_MAX_LENGTH);
      if (long !== undefined) return bad(`${field.label}: "${long.slice(0, 20)}…" is longer than ${WORD_LIST_MAX_LENGTH} characters.`);
      return { ok: true, value: list };
    }
    case 'phone':
    case 'text': {
      if (raw === null) return { ok: true, value: null };
      if (typeof raw !== 'string') return bad(`${field.label} must be text.`);
      const text = raw.trim();
      if (text === '') return { ok: true, value: null };
      if (CONTROL_CHARS.test(text)) return bad(`${field.label} cannot contain control characters.`);
      if (field.maxLength !== undefined && text.length > field.maxLength) return bad(`${field.label} can be at most ${field.maxLength} characters.`);
      if (field.kind === 'phone' && !PHONE_PATTERN.test(text)) return bad('Enter a valid support phone number, such as +251960010010.');
      return { ok: true, value: text };
    }
  }
}

export type PatchCheck =
  | { ok: true; data: SettingsValues }
  | { ok: false; errors: Record<string, string> };

/**
 * A whole patch: every key must be a setting, every value must pass its field. Collects every error (so a form can mark each field) and
 * returns the normalized values (trimmed, lists de-duplicated) to save.
 */
export function validateSettingsPatch(patch: Record<string, unknown>): PatchCheck {
  const data: SettingsValues = {};
  const errors: Record<string, string> = {};
  for (const [key, raw] of Object.entries(patch)) {
    const field = settingField(key);
    if (!field) {
      errors[key] = 'unknown_setting';
      continue;
    }
    const checked = validateSetting(field, raw);
    if (checked.ok) data[key] = checked.value;
    else errors[key] = checked.error;
  }
  return Object.keys(errors).length > 0 ? { ok: false, errors } : { ok: true, data };
}

function sameValue(a: SettingValue | undefined, b: SettingValue | undefined): boolean {
  if (Array.isArray(a) && Array.isArray(b)) return a.length === b.length && a.every((v, i) => v === b[i]);
  return a === b;
}

/** The keys whose value in `next` differs from `current`: what a form sends. A key `current` lacks counts as changed. */
export function changedSettings(current: SettingsValues, next: SettingsValues): SettingsValues {
  const out: SettingsValues = {};
  for (const [key, value] of Object.entries(next)) {
    if (!sameValue(current[key], value)) out[key] = value;
  }
  return out;
}

/** Does this patch contain a change that needs a written reason? */
export function patchNeedsReason(current: SettingsValues, patch: SettingsValues): boolean {
  return Object.keys(patch).some((key) => settingField(key)?.requiresReason && !sameValue(current[key], patch[key]));
}

/** A value as the history shows it. */
export function formatSettingValue(field: SettingField, value: SettingValue | undefined): string {
  if (value === null || value === undefined) return 'not set';
  if (typeof value === 'boolean') return value ? 'on' : 'off';
  if (Array.isArray(value)) return value.length === 0 ? 'empty' : `${value.length} ${value.length === 1 ? 'entry' : 'entries'}`;
  if (typeof value === 'number') return field.asPercent ? `${Number((value * 100).toFixed(2))}%` : String(value);
  return value;
}

export interface SettingChange {
  key: string;
  label: string;
  group: SettingGroupId;
  from: string;
  to: string;
  /** Word lists: what was added and what was removed. */
  added?: string[];
  removed?: string[];
}

/** What changed between two versions, in the registry's order, for the history. Columns that are not settings are skipped. */
export function describeChanges(before: SettingsValues, after: SettingsValues): SettingChange[] {
  const out: SettingChange[] = [];
  for (const field of SETTING_FIELDS) {
    const a = before[field.key];
    const b = after[field.key];
    if (sameValue(a, b)) continue;
    const change: SettingChange = { key: field.key, label: field.label, group: field.group, from: formatSettingValue(field, a), to: formatSettingValue(field, b) };
    if (field.kind === 'words') {
      const was = new Set(Array.isArray(a) ? a : []);
      const now = new Set(Array.isArray(b) ? b : []);
      change.added = [...now].filter((w) => !was.has(w));
      change.removed = [...was].filter((w) => !now.has(w));
    }
    out.push(change);
  }
  return out;
}

/** Only the settings out of a raw `system_configuration` row (as `to_jsonb` gives it), numbers as numbers. */
export function settingsOf(row: Record<string, unknown>): SettingsValues {
  const out: SettingsValues = {};
  for (const field of SETTING_FIELDS) {
    const raw = row[field.key];
    if (raw === undefined) continue;
    if (raw === null) out[field.key] = null;
    else if ((field.kind === 'int' || field.kind === 'decimal') && typeof raw === 'string') out[field.key] = Number(raw);
    else out[field.key] = raw as SettingValue;
  }
  return out;
}
