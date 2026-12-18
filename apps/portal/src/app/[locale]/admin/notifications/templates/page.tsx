import Link from 'next/link';
import { getNotificationTemplateAction, listNotificationTemplatesAction } from '@Gezalink/api/modules/notifications/actions';
import type { NotificationTemplateRow } from '@Gezalink/api/modules/notifications';

import { BillingPage, BillingUnavailable } from '@/components/billing/BillingPage';
import { Pill, inputClass } from '@/components/finance/finance-bits';
import { TemplateEditor } from '@/components/notifications/TemplateEditor';
import { Button } from '@/components/ui/button';
import { when } from '@/lib/finance';

export const metadata = { title: 'Notification templates | Gezalink Portal' };

type Raw = Record<string, string | string[] | undefined>;

const first = (v: string | string[] | undefined): string => (Array.isArray(v) ? (v[0] ?? '') : (v ?? '')).trim();

const CHANNEL_LABEL: Record<string, string> = { in_app: 'Bell (and push)', push: 'Push', email: 'Email' };
const LOCALE_LABEL: Record<string, string> = { en: 'English', am: 'Amharic' };

/** `key:channel:locale`, the address of the row being edited (a key holds dots and underscores, never a colon). */
const addressOf = (r: Pick<NotificationTemplateRow, 'key' | 'channel' | 'locale'>): string => `${r.key}:${r.channel}:${r.locale}`;

function parseAddress(raw: string): { key: string; channel: 'in_app' | 'push' | 'email'; locale: 'en' | 'am' } | null {
  const [key, channel, locale] = raw.split(':');
  if (!key || (channel !== 'in_app' && channel !== 'push' && channel !== 'email') || (locale !== 'en' && locale !== 'am')) return null;
  return { key, channel, locale };
}

export default async function NotificationTemplatesPage({ searchParams }: { searchParams: Promise<Raw> }) {
  const raw = await searchParams;
  const key = first(raw.key);
  const channel = first(raw.channel);
  const locale = first(raw.locale);
  const edit = parseAddress(first(raw.edit));

  const filter = {
    key: key || undefined,
    channel: channel === 'in_app' || channel === 'push' || channel === 'email' ? channel : undefined,
    locale: locale === 'en' || locale === 'am' ? locale : undefined,
  } as const;

  const res = await listNotificationTemplatesAction(filter);
  if (res.error) return <BillingUnavailable what="The templates" code={res.error.code} />;
  const rows = res.data;
  const edited = rows.filter((r) => !r.is_default).length;

  const query = (extra: Record<string, string> = {}): string => {
    const q = new URLSearchParams();
    if (filter.key) q.set('key', filter.key);
    if (filter.channel) q.set('channel', filter.channel);
    if (filter.locale) q.set('locale', filter.locale);
    for (const [k, v] of Object.entries(extra)) q.set(k, v);
    const s = q.toString();
    return `/admin/notifications/templates${s ? `?${s}` : ''}`;
  };

  // The row being edited is read on its own, so the form opens even when the filter hides it from the table.
  const editing = edit ? await getNotificationTemplateAction(edit) : null;

  return (
    <BillingPage
      title="Notification templates"
      subtitle={`${rows.length} template${rows.length === 1 ? '' : 's'} shown, ${edited} edited. Change the words of a notice here. Its links, category and placeholders belong to the code, and every change is kept in the audit log.`}
    >
      <form method="get" action="/admin/notifications/templates" className="flex flex-wrap items-end gap-3 rounded-xl border border-border bg-card p-4" role="search">
        <label className="space-y-1">
          <span className="text-xs font-medium text-muted-foreground">Key contains</span>
          <input name="key" defaultValue={key} placeholder="order, viewing.reminder…" className={inputClass} maxLength={80} />
        </label>
        <label className="space-y-1">
          <span className="text-xs font-medium text-muted-foreground">Channel</span>
          <select name="channel" defaultValue={filter.channel ?? ''} className={inputClass}>
            <option value="">All</option>
            <option value="in_app">Bell (and push)</option>
            <option value="push">Push only</option>
            <option value="email">Email</option>
          </select>
        </label>
        <label className="space-y-1">
          <span className="text-xs font-medium text-muted-foreground">Language</span>
          <select name="locale" defaultValue={filter.locale ?? ''} className={inputClass}>
            <option value="">All</option>
            <option value="en">English</option>
            <option value="am">Amharic</option>
          </select>
        </label>
        <Button type="submit">Filter</Button>
        {key || filter.channel || filter.locale ? (
          <Link href="/admin/notifications/templates" className="pb-2 text-sm text-muted-foreground underline underline-offset-2 hover:text-foreground">
            Clear
          </Link>
        ) : null}
      </form>

      {edit ? (
        editing?.error ? (
          <p role="alert" className="rounded-xl border border-border bg-card p-4 text-sm text-foreground">
            {editing.error.message === 'template_not_found' ? 'That template does not exist.' : 'That template could not be opened.'}{' '}
            <Link href={query()} className="underline underline-offset-2">
              Back to the list
            </Link>
          </p>
        ) : editing?.data ? (
          <TemplateEditor key={addressOf(editing.data)} row={editing.data} closeHref={query()} />
        ) : null
      ) : null}

      {rows.length === 0 ? (
        <p className="rounded-xl border border-border bg-card p-6 text-center text-sm text-muted-foreground">No template matches that filter.</p>
      ) : (
        <div className="overflow-x-auto rounded-xl border border-border bg-card">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-border text-left text-xs uppercase tracking-wide text-muted-foreground">
                <th className="px-4 py-3 font-medium">Key</th>
                <th className="px-4 py-3 font-medium">Channel</th>
                <th className="px-4 py-3 font-medium">Language</th>
                <th className="px-4 py-3 font-medium">Title</th>
                <th className="px-4 py-3 font-medium">Status</th>
                <th className="px-4 py-3 font-medium">
                  <span className="sr-only">Actions</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={addressOf(r)} className="border-b border-border align-top last:border-0">
                  <td className="px-4 py-3 font-mono text-xs font-semibold text-foreground">{r.key}</td>
                  <td className="px-4 py-3 whitespace-nowrap">{CHANNEL_LABEL[r.channel] ?? r.channel}</td>
                  <td className="px-4 py-3 whitespace-nowrap">{LOCALE_LABEL[r.locale] ?? r.locale}</td>
                  <td className="max-w-sm px-4 py-3 text-muted-foreground" lang={r.locale}>
                    {r.title}
                  </td>
                  <td className="px-4 py-3 whitespace-nowrap">
                    {r.is_default ? (
                      <Pill tone="neutral">Default</Pill>
                    ) : (
                      <span>
                        <Pill tone="success">Edited</Pill>
                        <span className="ml-2 text-xs text-muted-foreground">{when(r.updated_at)}</span>
                      </span>
                    )}
                  </td>
                  <td className="px-4 py-3 text-right">
                    <Link href={query({ edit: addressOf(r) })} className="text-sm font-medium text-primary underline-offset-2 hover:underline" aria-label={`Edit ${r.key}, ${LOCALE_LABEL[r.locale]}, ${CHANNEL_LABEL[r.channel]}`}>
                      Edit
                    </Link>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </BillingPage>
  );
}
