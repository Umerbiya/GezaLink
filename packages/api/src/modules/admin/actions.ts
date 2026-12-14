'use server';

/**
 * `admin` — Server Action wrappers (S6.1: the console's dashboard, flags and settings).
 *
 * Each action runs the service as the signed-in staff member (`runAsSessionActor`: one `withUser` transaction, the actor from
 * `current_actor()`), and the service asks the matrix: the dashboard per section (`listing.approve`, `payment.confirm`, `report.revenue`,
 * `audit.read`), flags as `feature_flag.manage` and settings as `settings.manage` (Admin only). A refusal is `FORBIDDEN`, `NOT_FOUND`,
 * `VALIDATION_ERROR` or `CONFLICT` with the bare code in `message` (`flag_not_found`, `invalid_audience`, `unknown_setting`, `no_change`,
 * `reason_required`). The parked-jobs console (dec-13 R4.1) asks `settings.manage` too and adds `outbox_kind_unhandled`.
 */

import { revalidatePath } from 'next/cache';

import { runAsSessionActor } from '../../session-actor';
import { getAdminDashboard } from './dashboard';
import { getFlagHistory, listFlagsAdmin, setFlag, type FlagAudienceValue } from './flag-admin';
import { listParkedJobs, moveParkedJobs, type OutboxAction } from './outbox';
import { getSettings, getSettingsHistory, saveSettings, type SaveSettingsInput } from './settings';

export async function getAdminDashboardAction() {
  return runAsSessionActor('getAdminDashboard', (tx, actor) => getAdminDashboard(tx, actor));
}

export async function listFlagsAdminAction() {
  return runAsSessionActor('listFlagsAdmin', (tx, actor) => listFlagsAdmin(tx, actor));
}

export async function setFlagAction(input: { key: string; enabled: boolean; audience?: FlagAudienceValue }) {
  const result = await runAsSessionActor('setFlag', (tx, actor) => setFlag(tx, actor, input));
  if (!result.error) revalidatePath('/admin/flags');
  return result;
}

export async function getFlagHistoryAction(input: { key: string; limit?: number }) {
  return runAsSessionActor('getFlagHistory', (tx, actor) => getFlagHistory(tx, actor, input));
}

export async function getSettingsAction() {
  return runAsSessionActor('getSettings', (tx, actor) => getSettings(tx, actor));
}

export async function getSettingsHistoryAction(input: { limit?: number } = {}) {
  return runAsSessionActor('getSettingsHistory', (tx, actor) => getSettingsHistory(tx, actor, input));
}

export async function saveSettingsAction(input: SaveSettingsInput) {
  const result = await runAsSessionActor('saveSettings', (tx, actor) => saveSettings(tx, actor, input));
  if (result.data?.ok) revalidatePath('/admin/settings');
  return result;
}

export async function listParkedJobsAction(input: { limit?: number } = {}) {
  return runAsSessionActor('listParkedJobs', (tx, actor) => listParkedJobs(tx, actor, input));
}

export async function moveParkedJobsAction(input: { ids: string[]; action: OutboxAction }) {
  const result = await runAsSessionActor('moveParkedJobs', (tx, actor) => moveParkedJobs(tx, actor, input));
  if (!result.error) revalidatePath('/admin/system/jobs');
  return result;
}
