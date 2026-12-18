'use server';

/**
 * `notifications` — Server Action wrappers (S5.5: the portal's preference centre).
 *
 * The same services the Expo app reaches through the REST contracts (`notifications.*`), run as the signed-in person. A refusal carries the
 * bare code in `message` (`notification_locked`, `account_suspended`).
 *
 * The template editor (dec-13 R6.3) is portal-only and Admin-only: its actions ask `settings.manage` through `templates-admin.ts`, and the
 * refusals of the table's guard come back as bare codes (`template_variable_unknown`, `template_copy_rule`, ...).
 */

import { revalidatePath } from 'next/cache';

import { runAsSessionActor } from '../../session-actor';
import {
  getMyNotificationPreferences,
  setMyNotificationLocale,
  setMyNotificationPreference,
  type SetPreferenceInput,
} from './service';
import {
  getNotificationTemplate,
  listNotificationTemplates,
  previewNotificationTemplate,
  resetNotificationTemplate,
  saveNotificationTemplate,
  type PreviewInput,
  type SaveTemplateInput,
  type TemplateAddress,
  type TemplateFilter,
} from './templates-admin';

export async function getMyNotificationPreferencesAction() {
  return runAsSessionActor('getMyNotificationPreferences', (tx, actor) => getMyNotificationPreferences(tx, actor));
}

export async function setMyNotificationPreferenceAction(input: SetPreferenceInput) {
  return runAsSessionActor('setMyNotificationPreference', (tx, actor) => setMyNotificationPreference(tx, actor, input));
}

export async function setMyNotificationLocaleAction(input: { locale: 'en' | 'am' }) {
  return runAsSessionActor('setMyNotificationLocale', (tx, actor) => setMyNotificationLocale(tx, actor, input));
}

const TEMPLATES_PATH = '/admin/notifications/templates';

export async function listNotificationTemplatesAction(filter: TemplateFilter = {}) {
  return runAsSessionActor('listNotificationTemplates', (tx, actor) => listNotificationTemplates(tx, actor, filter));
}

export async function getNotificationTemplateAction(input: TemplateAddress) {
  return runAsSessionActor('getNotificationTemplate', (tx, actor) => getNotificationTemplate(tx, actor, input));
}

export async function previewNotificationTemplateAction(input: PreviewInput) {
  return runAsSessionActor('previewNotificationTemplate', (tx, actor) => previewNotificationTemplate(tx, actor, input));
}

export async function saveNotificationTemplateAction(input: SaveTemplateInput) {
  const result = await runAsSessionActor('saveNotificationTemplate', (tx, actor) => saveNotificationTemplate(tx, actor, input));
  if (!result.error) revalidatePath(TEMPLATES_PATH);
  return result;
}

export async function resetNotificationTemplateAction(input: TemplateAddress) {
  const result = await runAsSessionActor('resetNotificationTemplate', (tx, actor) => resetNotificationTemplate(tx, actor, input));
  if (!result.error) revalidatePath(TEMPLATES_PATH);
  return result;
}
