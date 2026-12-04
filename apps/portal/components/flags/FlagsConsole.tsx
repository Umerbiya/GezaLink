'use client';

import { useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { getFlagHistoryAction, setFlagAction } from '@Gezalink/api/modules/admin/actions';
import type { FlagAdminRow, FlagHistoryRow } from '@Gezalink/api/modules/admin';

import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Switch } from '@/components/ui/switch';
import { Textarea } from '@/components/ui/textarea';
import { Pill } from '@/components/finance/finance-bits';
import { ROLE_OPTIONS, buildAudience, describeAudience, draftOf, isDirty, type AudienceDraft } from '@/lib/flags-console';
import { when } from '@/lib/finance';

/** The messages an Admin can meet, by the bare code the action returns. */
const ERROR_COPY: Record<string, string> = {
  invalid_audience: 'That audience is not valid. Check the roles, the percentage and the ids.',
  flag_not_found: 'That flag no longer exists. Reload the page.',
  FORBIDDEN: 'Only an Admin can change flags.',
};

function errorText(error: { code: string; message: string }): string {
  return ERROR_COPY[error.message] ?? ERROR_COPY[error.code] ?? 'The change could not be saved. Try again.';
}

export function FlagsConsole({ flags }: { flags: FlagAdminRow[] }) {
  return (
    <ul className="space-y-3">
      {flags.map((flag) => (
        <FlagCard key={flag.key} flag={flag} />
      ))}
    </ul>
  );
}

function FlagCard({ flag }: { flag: FlagAdminRow }) {
  const router = useRouter();
  const [enabled, setEnabled] = useState(flag.enabled);
  const [draft, setDraft] = useState<AudienceDraft>(() => draftOf(flag.audience));
  const [message, setMessage] = useState<{ tone: 'ok' | 'error'; text: string } | null>(null);
  const [pending, startTransition] = useTransition();
  const [history, setHistory] = useState<FlagHistoryRow[] | null>(null);
  const [historyBusy, setHistoryBusy] = useState(false);

  const built = buildAudience(draft);
  const dirty = isDirty(flag, enabled, draft);
  const inputId = `flag-${flag.key}`;

  const save = () => {
    if (!built.ok) {
      setMessage({ tone: 'error', text: built.error });
      return;
    }
    setMessage(null);
    startTransition(async () => {
      const res = await setFlagAction({ key: flag.key, enabled, audience: built.audience });
      if (res.error) {
        setMessage({ tone: 'error', text: errorText(res.error) });
        return;
      }
      setMessage({ tone: 'ok', text: res.data.changed ? 'Saved. The API picks it up within 30 seconds.' : 'Nothing to change.' });
      setHistory(null);
      router.refresh();
    });
  };

  const loadHistory = async () => {
    setHistoryBusy(true);
    const res = await getFlagHistoryAction({ key: flag.key, limit: 10 });
    setHistoryBusy(false);
    if (res.error) setMessage({ tone: 'error', text: errorText(res.error) });
    else setHistory(res.data);
  };

  return (
    <li className="rounded-xl border border-border bg-card p-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="font-mono text-sm font-semibold text-foreground">{flag.key}</p>
          <p className="mt-0.5 text-sm text-muted-foreground">{flag.description || 'No description.'}</p>
        </div>
        <div className="flex items-center gap-3">
          <Pill tone={flag.enabled ? 'success' : 'neutral'}>{describeAudience(flag.enabled, flag.audience)}</Pill>
          <label className="flex items-center gap-2 text-sm text-foreground" htmlFor={inputId}>
            <Switch id={inputId} checked={enabled} onCheckedChange={setEnabled} aria-label={`${flag.key} enabled`} />
            {enabled ? 'On' : 'Off'}
          </label>
        </div>
      </div>

      <fieldset className="mt-4 grid gap-4 border-t border-border pt-4 md:grid-cols-3" disabled={!enabled}>
        <legend className="sr-only">Who {flag.key} is on for</legend>
        <div className="space-y-2">
          <p className="text-xs font-medium text-muted-foreground">Roles (leave all unticked for everyone)</p>
          <div className="flex flex-wrap gap-x-4 gap-y-1">
            {ROLE_OPTIONS.map((role) => (
              <label key={role.value} className="flex items-center gap-1.5 text-sm text-foreground">
                <input
                  type="checkbox"
                  checked={draft.roles.includes(role.value)}
                  onChange={(e) => setDraft((d) => ({ ...d, roles: e.target.checked ? [...d.roles, role.value] : d.roles.filter((r) => r !== role.value) }))}
                />
                {role.label}
              </label>
            ))}
          </div>
        </div>
        <label className="space-y-2">
          <span className="text-xs font-medium text-muted-foreground">Percent of members (0 to 100)</span>
          <Input inputMode="numeric" value={draft.percent} onChange={(e) => setDraft((d) => ({ ...d, percent: e.target.value }))} placeholder="all" className="h-9" />
        </label>
        <label className="space-y-2">
          <span className="text-xs font-medium text-muted-foreground">Named profile ids (one per line)</span>
          <Textarea value={draft.profileIds} onChange={(e) => setDraft((d) => ({ ...d, profileIds: e.target.value }))} rows={2} className="min-h-0 font-mono text-xs" />
        </label>
      </fieldset>
      {!enabled ? <p className="mt-2 text-xs text-muted-foreground">The audience is kept while the flag is off, and applies when it goes on.</p> : null}

      <div className="mt-4 flex flex-wrap items-center justify-between gap-3 border-t border-border pt-3">
        <p className="text-xs text-muted-foreground">
          Changed {when(flag.updated_at)}
          {flag.updated_by_name ? ` by ${flag.updated_by_name}` : ''}
        </p>
        <div className="flex items-center gap-2">
          {message ? (
            <span role={message.tone === 'error' ? 'alert' : 'status'} className={message.tone === 'error' ? 'text-sm text-red-600 dark:text-red-400' : 'text-sm text-emerald-700 dark:text-emerald-300'}>
              {message.text}
            </span>
          ) : null}
          <Button type="button" variant="outline" size="sm" onClick={loadHistory} disabled={historyBusy}>
            {historyBusy ? 'Loading…' : 'History'}
          </Button>
          <Button type="button" size="sm" onClick={save} disabled={pending || !dirty}>
            {pending ? 'Saving…' : 'Save'}
          </Button>
        </div>
      </div>

      {history ? (
        <div className="mt-3 rounded-lg bg-muted/40 p-3">
          {history.length === 0 ? (
            <p className="text-sm text-muted-foreground">No changes recorded since the flag was created.</p>
          ) : (
            <ul className="space-y-1 text-sm">
              {history.map((h) => (
                <li key={h.at} className="flex flex-wrap justify-between gap-2">
                  <span className="text-foreground">
                    {h.actor_name ?? 'Someone'}: {describeAudience(h.old_enabled ?? false, h.old_audience)} → {describeAudience(h.new_enabled ?? false, h.new_audience)}
                  </span>
                  <span className="text-xs text-muted-foreground">{when(h.at)}</span>
                </li>
              ))}
            </ul>
          )}
        </div>
      ) : null}
    </li>
  );
}
