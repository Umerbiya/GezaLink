'use client';

import { useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { saveSettingsAction } from '@Gezalink/api/modules/admin/actions';
import {
  SETTING_GROUPS,
  SETTINGS_NOTE_MAX_LENGTH,
  changedSettings,
  fieldsOf,
  patchNeedsReason,
  type SettingField,
  type SettingGroup,
  type SettingsValues,
} from '@Gezalink/core-sdk/settings';

import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Switch } from '@/components/ui/switch';
import { Textarea } from '@/components/ui/textarea';
import { inputClass } from '@/components/finance/finance-bits';
import { parseDraft, settingsErrorText, toDraft, type Draft } from '@/lib/settings-editor';

/**
 * The grouped settings editor (S6.1). One form per group, each saved on its own as one new version of `system_configuration`; the note
 * is kept with the version. Everything is checked here with the registry's own sentences, again by the action, and a last time by the
 * database. Turning listing fees on or off needs a written reason (and a confirmation): it starts or stops charging every lister.
 */
export function SettingsEditor({ values }: { values: SettingsValues }) {
  return (
    <div className="space-y-6">
      {SETTING_GROUPS.map((group) => (
        <GroupForm key={group.id} group={group} values={values} />
      ))}
    </div>
  );
}

function GroupForm({ group, values }: { group: SettingGroup; values: SettingsValues }) {
  const router = useRouter();
  const fields = fieldsOf(group.id);
  const [draft, setDraft] = useState<Draft>(() => toDraft(group.id, values));
  const [note, setNote] = useState('');
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [message, setMessage] = useState<{ tone: 'ok' | 'error'; text: string } | null>(null);
  const [pending, startTransition] = useTransition();

  const parsed = parseDraft(group.id, draft);
  const patch = changedSettings(values, parsed.values);
  const dirty = Object.keys(patch).length > 0 || Object.keys(parsed.errors).length > 0;
  const needsReason = Object.keys(parsed.errors).length === 0 && patchNeedsReason(values, patch);

  const set = (key: string, value: string | boolean) => {
    setDraft((d) => ({ ...d, [key]: value }));
    setErrors((e) => {
      if (!(key in e)) return e;
      const { [key]: _gone, ...rest } = e;
      void _gone;
      return rest;
    });
    setMessage(null);
  };

  const submit = (event: React.FormEvent) => {
    event.preventDefault();
    setMessage(null);
    if (Object.keys(parsed.errors).length > 0) {
      setErrors(parsed.errors);
      setMessage({ tone: 'error', text: 'Fix the fields marked below.' });
      return;
    }
    if (Object.keys(patch).length === 0) {
      setMessage({ tone: 'error', text: settingsErrorText('no_change') });
      return;
    }
    if (needsReason && note.trim() === '') {
      setMessage({ tone: 'error', text: settingsErrorText('reason_required') });
      return;
    }
    if ('billing_enforce' in patch) {
      const question = patch.billing_enforce ? 'Start charging listing fees to every lister?' : 'Stop charging listing fees and give every listing a free slot?';
      if (!window.confirm(question)) return;
    }
    startTransition(async () => {
      const res = await saveSettingsAction({ patch, note: note.trim() === '' ? null : note.trim() });
      if (res.error) {
        setMessage({ tone: 'error', text: settingsErrorText(res.error.message) });
        return;
      }
      if (!res.data.ok) {
        setErrors(res.data.errors);
        setMessage({ tone: 'error', text: 'Fix the fields marked below.' });
        return;
      }
      setDraft(toDraft(group.id, { ...values, ...parsed.values }));
      setNote('');
      setErrors({});
      setMessage({ tone: 'ok', text: 'Saved as a new version. Other servers pick it up within a minute.' });
      router.refresh();
    });
  };

  return (
    <form onSubmit={submit} className="rounded-xl border border-border bg-card p-5" aria-labelledby={`group-${group.id}`} noValidate>
      <h2 id={`group-${group.id}`} className="text-base font-semibold text-foreground">
        {group.label}
      </h2>
      <p className="mt-0.5 text-sm text-muted-foreground">{group.description}</p>

      <div className="mt-4 space-y-5">
        {fields.map((field) => (
          <FieldRow key={field.key} field={field} value={draft[field.key]} error={errors[field.key]} onChange={(v) => set(field.key, v)} />
        ))}
      </div>

      <div className="mt-5 space-y-3 border-t border-border pt-4">
        <label className="block space-y-1">
          <span className="text-xs font-medium text-muted-foreground">
            {needsReason ? 'Reason for this change (required)' : 'Why are you changing this? (optional, kept with the version)'}
          </span>
          <input
            value={note}
            onChange={(e) => setNote(e.target.value)}
            maxLength={SETTINGS_NOTE_MAX_LENGTH}
            className={inputClass}
            aria-required={needsReason}
            aria-invalid={needsReason && note.trim() === ''}
          />
        </label>
        <div className="flex items-center justify-end gap-3">
          {message ? (
            <span role={message.tone === 'error' ? 'alert' : 'status'} className={message.tone === 'error' ? 'text-sm text-red-600 dark:text-red-400' : 'text-sm text-emerald-700 dark:text-emerald-300'}>
              {message.text}
            </span>
          ) : null}
          <Button type="submit" disabled={pending || !dirty}>
            {pending ? 'Saving…' : `Save ${group.label.toLowerCase()}`}
          </Button>
        </div>
      </div>
    </form>
  );
}

function FieldRow({ field, value, error, onChange }: { field: SettingField; value: string | boolean | undefined; error: string | undefined; onChange: (v: string | boolean) => void }) {
  const id = `setting-${field.key}`;
  const helpId = `${id}-help`;
  const errorId = `${id}-error`;
  const describedBy = error ? `${helpId} ${errorId}` : helpId;

  if (field.kind === 'boolean') {
    return (
      <div className="flex items-start justify-between gap-4">
        <div className="min-w-0">
          <label htmlFor={id} className="text-sm font-medium text-foreground">
            {field.label}
          </label>
          <p id={helpId} className="mt-0.5 text-xs text-muted-foreground">
            {field.help}
          </p>
        </div>
        <Switch id={id} checked={value === true} onCheckedChange={onChange} aria-describedby={helpId} />
      </div>
    );
  }

  return (
    <div className="space-y-1.5">
      <label htmlFor={id} className="block text-sm font-medium text-foreground">
        {field.label}
      </label>
      {field.kind === 'words' ? (
        <Textarea
          id={id}
          rows={4}
          value={typeof value === 'string' ? value : ''}
          onChange={(e) => onChange(e.target.value)}
          aria-describedby={describedBy}
          aria-invalid={Boolean(error)}
          className="font-mono text-xs"
        />
      ) : (
        <Input
          id={id}
          type="text"
          inputMode={field.kind === 'int' || field.kind === 'decimal' ? 'decimal' : field.kind === 'phone' ? 'tel' : 'text'}
          value={typeof value === 'string' ? value : ''}
          onChange={(e) => onChange(e.target.value)}
          aria-describedby={describedBy}
          aria-invalid={Boolean(error)}
          className="h-9 max-w-sm"
        />
      )}
      <p id={helpId} className="text-xs text-muted-foreground">
        {field.help}
      </p>
      {error ? (
        <p id={errorId} role="alert" className="text-xs text-red-600 dark:text-red-400">
          {error}
        </p>
      ) : null}
    </div>
  );
}
