import type { SettingsVersion } from '@Gezalink/api/modules/admin';

import { Empty } from '@/components/finance/finance-bits';
import { when } from '@/lib/finance';

/** The versions of `system_configuration`, newest first: when, who, the reason, and what each one changed against the version before. */
export function SettingsHistory({ versions }: { versions: SettingsVersion[] }) {
  if (versions.length === 0) return <Empty title="No versions yet" body="The first save will appear here." />;
  return (
    <ol className="space-y-3">
      {versions.map((v, i) => (
        <li key={v.version_id} className="rounded-xl border border-border bg-card p-4">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <p className="text-sm font-medium text-foreground">
              {i === 0 ? 'Current version' : 'Earlier version'}
              <span className="font-normal text-muted-foreground"> · {v.saved_by_name ?? 'The system'}</span>
            </p>
            <p className="text-xs text-muted-foreground">{when(v.saved_at)}</p>
          </div>
          {v.note ? <p className="mt-1 text-sm text-foreground">“{v.note}”</p> : null}
          {v.changes.length > 0 ? (
            <ul className="mt-2 space-y-1 text-sm">
              {v.changes.map((c) => (
                <li key={c.key} className="text-muted-foreground">
                  <span className="text-foreground">{c.label}:</span> {c.from} → {c.to}
                  {c.added && c.added.length > 0 ? <span> · added {c.added.map((w) => `“${w}”`).join(', ')}</span> : null}
                  {c.removed && c.removed.length > 0 ? <span> · removed {c.removed.map((w) => `“${w}”`).join(', ')}</span> : null}
                </li>
              ))}
            </ul>
          ) : (
            <p className="mt-2 text-xs text-muted-foreground">{v.oldest ? 'The oldest version on record, nothing before it to compare.' : 'No setting differs from the version before.'}</p>
          )}
        </li>
      ))}
    </ol>
  );
}
