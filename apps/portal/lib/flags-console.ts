/**
 * Pure rules of the flag console (S6.1): the audience a form builds, and how an audience reads in a sentence. The evaluator is
 * `packages/api/src/modules/admin/flags.ts` (a malformed audience is OFF for everyone there, so `buildAudience` refuses what it would
 * refuse); the database door checks the same shape again.
 */

export const ROLE_OPTIONS = [
  { value: 'admin', label: 'Admin' },
  { value: 'moderator', label: 'Moderator' },
  { value: 'finance', label: 'Finance' },
  { value: 'user', label: 'Members' },
] as const;

export type AudienceValue = { roles?: string[]; profile_ids?: string[]; percent?: number };

export interface AudienceDraft {
  roles: string[];
  /** The percent box as typed; blank means no percentage. */
  percent: string;
  /** One id per line (commas and spaces also separate). */
  profileIds: string;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function draftOf(audience: AudienceValue | null | undefined): AudienceDraft {
  return {
    roles: [...(audience?.roles ?? [])],
    percent: audience?.percent === undefined ? '' : String(audience.percent),
    profileIds: (audience?.profile_ids ?? []).join('\n'),
  };
}

export function parseProfileIds(text: string): string[] {
  const seen = new Set<string>();
  for (const part of text.split(/[\s,;]+/)) {
    const id = part.trim().toLowerCase();
    if (id !== '') seen.add(id);
  }
  return [...seen];
}

export type BuiltAudience = { ok: true; audience: AudienceValue } | { ok: false; error: string };

/** The form's draft as the audience to save. An empty draft is `{}`: on for everyone. */
export function buildAudience(draft: AudienceDraft): BuiltAudience {
  const audience: AudienceValue = {};
  if (draft.roles.length > 0) {
    const allowed = new Set<string>(ROLE_OPTIONS.map((r) => r.value));
    if (draft.roles.some((r) => !allowed.has(r))) return { ok: false, error: 'Pick roles from the list.' };
    audience.roles = ROLE_OPTIONS.map((r) => r.value as string).filter((v) => draft.roles.includes(v));
  }
  const percentText = draft.percent.trim();
  if (percentText !== '') {
    const percent = Number(percentText);
    if (!Number.isInteger(percent) || percent < 0 || percent > 100) return { ok: false, error: 'The percentage must be a whole number from 0 to 100.' };
    audience.percent = percent;
  }
  const ids = parseProfileIds(draft.profileIds);
  if (ids.length > 0) {
    const bad = ids.find((id) => !UUID.test(id));
    if (bad !== undefined) return { ok: false, error: `"${bad.slice(0, 40)}" is not a profile id (a UUID).` };
    audience.profile_ids = ids;
  }
  return { ok: true, audience };
}

const ROLE_LABEL = Object.fromEntries(ROLE_OPTIONS.map((r) => [r.value, r.label])) as Record<string, string>;

function list(items: string[]): string {
  if (items.length <= 1) return items.join('');
  return `${items.slice(0, -1).join(', ')} and ${items[items.length - 1]}`;
}

/** `Off for everyone`, `On for everyone`, `On for Admin and Moderator, 10% of members and 2 named people`. */
export function describeAudience(enabled: boolean, audience: AudienceValue | null | undefined): string {
  if (!enabled) return 'Off for everyone';
  const a = audience ?? {};
  const parts: string[] = [];
  if (a.roles && a.roles.length > 0) parts.push(list(a.roles.map((r) => ROLE_LABEL[r] ?? r)));
  if (a.percent !== undefined) parts.push(`${a.percent}% of members`);
  if (a.profile_ids && a.profile_ids.length > 0) parts.push(`${a.profile_ids.length} named ${a.profile_ids.length === 1 ? 'person' : 'people'}`);
  return parts.length === 0 ? 'On for everyone' : `On for ${list(parts)}`;
}

/** Has the draft moved away from what is saved? */
export function isDirty(saved: { enabled: boolean; audience: AudienceValue }, enabled: boolean, draft: AudienceDraft): boolean {
  if (saved.enabled !== enabled) return true;
  const built = buildAudience(draft);
  if (!built.ok) return true;
  return JSON.stringify(normalize(saved.audience)) !== JSON.stringify(normalize(built.audience));
}

function normalize(a: AudienceValue): AudienceValue {
  return {
    ...(a.roles ? { roles: [...a.roles].sort() } : {}),
    ...(a.profile_ids ? { profile_ids: [...a.profile_ids].map((i) => i.toLowerCase()).sort() } : {}),
    ...(a.percent !== undefined ? { percent: a.percent } : {}),
  };
}
