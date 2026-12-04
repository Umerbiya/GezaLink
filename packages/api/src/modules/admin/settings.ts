/**
 * `admin` — the grouped settings editor's service (S6.1).
 *
 * `system_configuration` is append only: a save is a NEW row, the newest is current, and the old ones are the version history. `authenticated`
 * has no grant on the table, so everything goes through the Admin-only doors of migration `20261211100000_v2_admin_console`:
 * `_settings_current`, `_settings_history`, and `_settings_save`, which copies the whole current row in SQL and overlays the patch (so a
 * column this code does not know about is carried, never reset).
 *
 * Authorization is `settings.manage` (Admin only) for the read and the write alike. Validation is `@Gezalink/core-sdk/settings`, the same
 * list the form uses; a refusal there comes back as `{ ok: false, errors }` (field → sentence), not as a thrown error, so a form can mark
 * each field. SQL refusals are bare codes: `unknown_setting`, `no_change`, `reason_required`.
 */

import {
  SETTINGS_NOTE_MAX_LENGTH,
  changedSettings,
  describeChanges,
  patchNeedsReason,
  settingsOf,
  validateSettingsPatch,
  type SettingChange,
  type SettingsValues,
} from '@Gezalink/core-sdk/settings';

import { DomainError } from '../../core/errors';
import { assertCan, type Actor } from '../../core/permissions';
import type { Tx } from '../../core/tx';
import { invalidateSystemSettings } from '../../system-settings';

export interface SettingsView {
  /** The id of the version being shown; a save sends nothing back about it, so the page just reloads. */
  version_id: string;
  saved_at: string;
  values: SettingsValues;
}

export interface SettingsVersion {
  version_id: string;
  saved_at: string;
  saved_by_id: string | null;
  saved_by_name: string | null;
  note: string | null;
  /** Against the version before it; empty for the oldest one shown (nothing to compare with). */
  changes: SettingChange[];
  /** True when there is no older version in the page to compare with. */
  oldest: boolean;
}

type CurrentRow = Record<string, unknown> & { id: string; created_at: string };

async function readCurrent(tx: Tx): Promise<CurrentRow> {
  const rows = await tx.$queryRaw<{ v: CurrentRow }[]>`SELECT public._settings_current() AS v`;
  const row = rows[0]?.v;
  if (!row) throw new DomainError('settings_unavailable');
  return row;
}

export async function getSettings(tx: Tx, actor: Actor): Promise<SettingsView> {
  assertCan(actor, 'settings.manage');
  const row = await readCurrent(tx);
  return { version_id: row.id, saved_at: row.created_at, values: settingsOf(row) };
}

export async function getSettingsHistory(tx: Tx, actor: Actor, input: { limit?: number } = {}): Promise<SettingsVersion[]> {
  assertCan(actor, 'settings.manage');
  const limit = Math.min(Math.max(Math.trunc(input.limit ?? 20), 1), 50);
  // one more than asked, so the last one shown has an older version to be compared with
  const rows = await tx.$queryRaw<
    { version_id: string; created_at: Date; created_by: string | null; created_by_name: string | null; note: string | null; config: Record<string, unknown> }[]
  >`SELECT * FROM public._settings_history(${limit + 1}::int)`;
  const shown = rows.slice(0, limit);
  return shown.map((row, i) => {
    const older = rows[i + 1];
    return {
      version_id: row.version_id,
      saved_at: new Date(row.created_at).toISOString(),
      saved_by_id: row.created_by,
      saved_by_name: row.created_by_name,
      note: row.note,
      changes: older ? describeChanges(settingsOf(older.config), settingsOf(row.config)) : [],
      oldest: !older,
    };
  });
}

export type SaveSettingsInput = { patch: Record<string, unknown>; note?: string | null };
export type SaveSettingsResult =
  | { ok: true; version_id: string; changed: string[] }
  | { ok: false; errors: Record<string, string> };

export async function saveSettings(tx: Tx, actor: Actor, input: SaveSettingsInput): Promise<SaveSettingsResult> {
  assertCan(actor, 'settings.manage');

  const checked = validateSettingsPatch(input.patch);
  if (!checked.ok) return { ok: false, errors: checked.errors };

  const note = (input.note ?? '').trim();
  if (note.length > SETTINGS_NOTE_MAX_LENGTH) return { ok: false, errors: { note: `The note can be at most ${SETTINGS_NOTE_MAX_LENGTH} characters.` } };

  // Only what differs is sent, so the version's audit row names exactly what changed; the door re-checks every one of these facts.
  const current = settingsOf(await readCurrent(tx));
  const patch = changedSettings(current, checked.data);
  if (Object.keys(patch).length === 0) throw new DomainError('no_change');
  if (patchNeedsReason(current, patch) && note === '') throw new DomainError('reason_required');

  const rows = await tx.$queryRaw<{ id: string }[]>`
    SELECT public._settings_save(${JSON.stringify(patch)}::jsonb, ${note === '' ? null : note}) AS id`;
  const versionId = rows[0]?.id;
  if (!versionId) throw new DomainError('settings_unavailable');

  // this process reads the new version at once; another one within its cache window (60 s)
  invalidateSystemSettings();
  return { ok: true, version_id: versionId, changed: Object.keys(patch) };
}
