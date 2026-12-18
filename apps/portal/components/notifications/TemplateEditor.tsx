'use client';

import { useEffect, useRef, useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import {
  previewNotificationTemplateAction,
  resetNotificationTemplateAction,
  saveNotificationTemplateAction,
} from '@Gezalink/api/modules/notifications/actions';
import type { NotificationTemplateRow, TemplatePreview, TemplateProblem } from '@Gezalink/api/modules/notifications';

import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { Pill } from '@/components/finance/finance-bits';
import { when } from '@/lib/finance';
import { errorsFor, insertAt, placeholder, problemError, saveFailure, type FormError } from '@/lib/notification-templates';

const TITLE_MAX = 200;
const BODY_MAX = 2000;
/** Wait for the Admin to stop typing before asking the server to render. */
const PREVIEW_DELAY_MS = 250;

type FieldName = 'title' | 'body';

export function TemplateEditor({ row, closeHref }: { row: NotificationTemplateRow; closeHref: string }) {
  const router = useRouter();
  const [title, setTitle] = useState(row.title);
  const [body, setBody] = useState(row.body);
  const [preview, setPreview] = useState<{ for: { title: string; body: string }; result: TemplatePreview } | null>(null);
  const [previewFailed, setPreviewFailed] = useState(false);
  const [saveErrors, setSaveErrors] = useState<FormError[]>([]);
  const [notice, setNotice] = useState<string | null>(null);
  const [confirmingReset, setConfirmingReset] = useState(false);
  const [pending, startTransition] = useTransition();

  const titleRef = useRef<HTMLInputElement>(null);
  const bodyRef = useRef<HTMLTextAreaElement>(null);
  const lastField = useRef<FieldName>('body');
  const ticket = useRef(0);

  const dirty = title !== row.title || body !== row.body;
  const settled = preview !== null && preview.for.title === title && preview.for.body === body;
  const problems: TemplateProblem[] = settled ? preview.result.problems : [];

  // The preview is rendered by the server, with the function the sender uses, so it cannot drift from what a recipient gets.
  useEffect(() => {
    const mine = ++ticket.current;
    const timer = setTimeout(async () => {
      const res = await previewNotificationTemplateAction({ key: row.key, channel: row.channel, locale: row.locale, title, body });
      if (mine !== ticket.current) return;
      if (res.error) {
        setPreviewFailed(true);
        return;
      }
      setPreviewFailed(false);
      setPreview({ for: { title, body }, result: res.data });
    }, PREVIEW_DELAY_MS);
    return () => clearTimeout(timer);
  }, [row.key, row.channel, row.locale, title, body]);

  const edit = (field: FieldName, value: string) => {
    if (field === 'title') setTitle(value);
    else setBody(value);
    setSaveErrors([]);
    setNotice(null);
    setConfirmingReset(false);
  };

  const insert = (name: string) => {
    const field = lastField.current;
    const el = field === 'title' ? titleRef.current : bodyRef.current;
    const current = field === 'title' ? title : body;
    const at = insertAt(current, el?.selectionStart ?? current.length, el?.selectionEnd ?? current.length, placeholder(name));
    edit(field, at.value);
    requestAnimationFrame(() => {
      el?.focus();
      el?.setSelectionRange(at.caret, at.caret);
    });
  };

  const save = () => {
    setNotice(null);
    startTransition(async () => {
      const res = await saveNotificationTemplateAction({ key: row.key, channel: row.channel, locale: row.locale, title, body });
      if (res.error) {
        setSaveErrors(saveFailure(res.error, problems));
        return;
      }
      setSaveErrors([]);
      setNotice(res.data.changed ? 'Saved. The next notice of this kind uses this wording.' : 'Nothing to change.');
      router.refresh();
    });
  };

  const reset = () => {
    setNotice(null);
    startTransition(async () => {
      const res = await resetNotificationTemplateAction({ key: row.key, channel: row.channel, locale: row.locale });
      setConfirmingReset(false);
      if (res.error) {
        setSaveErrors(saveFailure(res.error));
        return;
      }
      setSaveErrors([]);
      setTitle(row.default_title);
      setBody(row.default_body);
      setNotice(res.data.changed ? 'Reset. The code\'s own wording is back.' : 'This row already has the default wording.');
      router.refresh();
    });
  };

  // What to show under each field: the failure of the last save if there is one, else what the live check found.
  const errors: FormError[] = saveErrors.length > 0 ? saveErrors : problems.map(problemError);
  const fieldErrors = (field: FieldName) => errorsFor(errors, field);
  const formErrors = errorsFor(errors, 'form');

  const rendered = settled ? preview.result.rendered : null;
  const language = row.locale === 'am' ? 'Amharic' : 'English';

  return (
    <section aria-label={`Edit ${row.key}`} className="rounded-xl border border-border bg-card p-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 className="font-mono text-base font-semibold text-foreground">{row.key}</h2>
          <p className="mt-0.5 text-sm text-muted-foreground">
            {language} · {channelLabel(row)} · category {row.category.replace(/_/g, ' ')}
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Pill tone={row.is_default ? 'neutral' : 'success'}>{row.is_default ? 'Default wording' : 'Edited'}</Pill>
          <a href={closeHref} className="text-sm text-muted-foreground underline underline-offset-2 hover:text-foreground">
            Close
          </a>
        </div>
      </div>

      <div className="mt-5 grid gap-6 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
        <div className="space-y-4">
          <div className="space-y-1.5">
            <label htmlFor="template-title" className="text-sm font-medium text-foreground">
              Title <span className="font-normal text-muted-foreground">(the subject of an email, the heading of a bell notice and of a push)</span>
            </label>
            <Input
              id="template-title"
              ref={titleRef}
              value={title}
              onChange={(e) => edit('title', e.target.value)}
              onFocus={() => (lastField.current = 'title')}
              aria-invalid={fieldErrors('title').length > 0}
              aria-describedby="template-title-errors"
              lang={row.locale}
            />
            <FieldFeedback id="template-title-errors" errors={fieldErrors('title')} count={[...title].length} max={TITLE_MAX} />
          </div>

          <div className="space-y-1.5">
            <label htmlFor="template-body" className="text-sm font-medium text-foreground">
              Message
            </label>
            <Textarea
              id="template-body"
              ref={bodyRef}
              value={body}
              onChange={(e) => edit('body', e.target.value)}
              onFocus={() => (lastField.current = 'body')}
              rows={6}
              aria-invalid={fieldErrors('body').length > 0}
              aria-describedby="template-body-errors"
              lang={row.locale}
            />
            <FieldFeedback id="template-body-errors" errors={fieldErrors('body')} count={[...body].length} max={BODY_MAX} />
          </div>

          {formErrors.length > 0 ? (
            <div role="alert" className="rounded-lg border border-red-300 bg-red-50 p-3 text-sm text-red-700 dark:border-red-900 dark:bg-red-950/40 dark:text-red-300">
              {formErrors.map((m) => (
                <p key={m}>{m}</p>
              ))}
            </div>
          ) : null}
          {notice ? (
            <p role="status" className="text-sm text-emerald-700 dark:text-emerald-300">
              {notice}
            </p>
          ) : null}

          <div className="flex flex-wrap items-center gap-2 border-t border-border pt-4">
            <Button type="button" onClick={save} disabled={pending || !dirty || !settled || problems.length > 0}>
              {pending ? 'Saving…' : 'Save wording'}
            </Button>
            {confirmingReset ? (
              <span className="flex flex-wrap items-center gap-2 text-sm">
                <span className="text-muted-foreground">Write the code&apos;s own wording over this row? The current text stays in the audit log.</span>
                <Button type="button" size="sm" variant="destructive" onClick={reset} disabled={pending}>
                  Reset
                </Button>
                <Button type="button" size="sm" variant="outline" onClick={() => setConfirmingReset(false)} disabled={pending}>
                  Cancel
                </Button>
              </span>
            ) : (
              <Button type="button" variant="outline" onClick={() => setConfirmingReset(true)} disabled={pending || row.is_default}>
                Reset to default
              </Button>
            )}
          </div>
          <p className="text-xs text-muted-foreground">
            {row.is_default ? 'Not edited since it was seeded.' : `Last edited ${when(row.updated_at)}${row.updated_by_name ? ` by ${row.updated_by_name}` : ''}.`}
          </p>
        </div>

        <div className="space-y-5">
          <div>
            <h3 className="text-sm font-semibold text-foreground">Placeholders</h3>
            <p className="mt-0.5 text-xs text-muted-foreground">Only these can appear in the wording. Click one to insert it where the cursor is.</p>
            <ul className="mt-2 flex flex-wrap gap-1.5">
              {row.variables.map((name) => (
                <li key={name}>
                  <button
                    type="button"
                    onClick={() => insert(name)}
                    className="rounded-md border border-border bg-muted/40 px-2 py-1 font-mono text-xs text-foreground hover:bg-muted"
                    title={row.derived.includes(name) ? 'The code fills this in the recipient\'s language.' : 'Filled from the notice\'s own data.'}
                  >
                    {placeholder(name)}
                    {row.derived.includes(name) ? <span className="ml-1 font-sans text-[10px] text-muted-foreground">derived</span> : null}
                  </button>
                </li>
              ))}
            </ul>
            {row.derived.length > 0 ? (
              <p className="mt-2 text-xs text-muted-foreground">A derived placeholder is a phrase the code builds in the recipient&apos;s language (a reason, a date). Its sentence is not edited here.</p>
            ) : null}
          </div>

          <div>
            <h3 className="text-sm font-semibold text-foreground">Preview</h3>
            <p className="mt-0.5 text-xs text-muted-foreground">
              Rendered by the same function the sender uses, with sample values{row.also_push ? '. The push of this notice shows the same words' : ''}.
            </p>
            <div className="mt-2 rounded-lg border border-border bg-background p-3" aria-live="polite">
              {previewFailed ? (
                <p className="text-sm text-red-600 dark:text-red-400">The preview could not be loaded. You can still save: the database checks the wording.</p>
              ) : rendered ? (
                <>
                  <p className="text-sm font-semibold text-foreground" lang={row.locale}>
                    {rendered.title}
                  </p>
                  <p className="mt-1 whitespace-pre-wrap text-sm text-foreground" lang={row.locale}>
                    {rendered.body}
                  </p>
                  <p className="mt-2 font-mono text-[11px] text-muted-foreground">Opens {rendered.web_path}</p>
                </>
              ) : settled ? (
                <p className="text-sm text-muted-foreground">Nothing to show until the placeholders above are fixed.</p>
              ) : (
                <p className="text-sm text-muted-foreground">Rendering…</p>
              )}
            </div>
          </div>

          <details className="text-sm">
            <summary className="cursor-pointer font-semibold text-foreground">The code&apos;s default wording</summary>
            <div className="mt-2 rounded-lg bg-muted/40 p-3" lang={row.locale}>
              <p className="font-medium text-foreground">{row.default_title}</p>
              <p className="mt-1 whitespace-pre-wrap text-muted-foreground">{row.default_body}</p>
            </div>
          </details>
        </div>
      </div>
    </section>
  );
}

function channelLabel(row: NotificationTemplateRow): string {
  if (row.channel === 'email') return 'email';
  if (row.channel === 'push') return 'push';
  return row.also_push ? 'bell notice and push' : 'bell notice';
}

function FieldFeedback({ id, errors, count, max }: { id: string; errors: string[]; count: number; max: number }) {
  return (
    <div id={id} className="flex items-start justify-between gap-3">
      <div role={errors.length > 0 ? 'alert' : undefined} className="space-y-0.5 text-sm text-red-600 dark:text-red-400">
        {errors.map((m) => (
          <p key={m}>{m}</p>
        ))}
      </div>
      <span className={count > max ? 'shrink-0 text-xs text-red-600 dark:text-red-400' : 'shrink-0 text-xs text-muted-foreground'}>
        {count} / {max}
      </span>
    </div>
  );
}
