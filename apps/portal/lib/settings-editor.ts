import {
  fieldsOf,
  settingField,
  validateSetting,
  type SettingField,
  type SettingGroupId,
  type SettingsValues,
} from '@Gezalink/core-sdk/settings';

/**
 * Pure rules of the settings editor's forms (S6.1): a saved value as the text a person edits, and the text back to a value the registry
 * will accept. The form shows a sentence per field (`validateSetting`), the action asks the same function again, and the database door
 * and the table's CHECK constraints are the last word.
 */

export type DraftValue = string | boolean;
export type Draft = Record<string, DraftValue>;

/** One field's saved value as it is edited: a number or a text as a string, a list one entry per line, a switch as a boolean. */
export function toDraftValue(field: SettingField, value: SettingsValues[string] | undefined): DraftValue {
  if (field.kind === 'boolean') return value === true;
  if (field.kind === 'words') return Array.isArray(value) ? value.join('\n') : '';
  if (value === null || value === undefined) return '';
  return String(value);
}

export function toDraft(group: SettingGroupId, values: SettingsValues): Draft {
  return Object.fromEntries(fieldsOf(group).map((f) => [f.key, toDraftValue(f, values[f.key])]));
}

/** What a text becomes before the registry looks at it. A blank number is NaN, so it is refused with the field's own sentence. */
export function fromDraftValue(field: SettingField, raw: DraftValue | undefined): unknown {
  switch (field.kind) {
    case 'boolean':
      return raw === true;
    case 'int':
    case 'decimal': {
      const text = typeof raw === 'string' ? raw.trim() : '';
      return text === '' ? Number.NaN : Number(text);
    }
    case 'words':
      return typeof raw === 'string' ? raw.split(/\r?\n/) : [];
    default:
      return typeof raw === 'string' ? raw : '';
  }
}

export type ParsedDraft = { values: SettingsValues; errors: Record<string, string> };

/** Every field of the group, checked: the values to save, and a sentence for each field that is wrong. */
export function parseDraft(group: SettingGroupId, draft: Draft): ParsedDraft {
  const values: SettingsValues = {};
  const errors: Record<string, string> = {};
  for (const field of fieldsOf(group)) {
    const checked = validateSetting(field, fromDraftValue(field, draft[field.key]));
    if (checked.ok) values[field.key] = checked.value;
    else errors[field.key] = checked.error;
  }
  return { values, errors };
}

/** The sentence for an error code an action can return. */
export function settingsErrorText(code: string): string {
  switch (code) {
    case 'no_change':
      return 'Nothing changed, so nothing was saved.';
    case 'reason_required':
      return 'Switching listing fees on or off needs a reason. Write one below.';
    case 'unknown_setting':
      return 'One of the settings is not recognised. Reload the page.';
    case 'forbidden':
    case 'FORBIDDEN':
      return 'Only an Admin can change settings.';
    default:
      return 'The settings could not be saved. Try again.';
  }
}

export { settingField };
