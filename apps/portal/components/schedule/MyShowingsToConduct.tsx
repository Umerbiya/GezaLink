import Link from 'next/link';
import type { ShowingRow } from '@Gezalink/api/domain/showings';

import { formatShowingWhen, ShowingStatusBadge } from '@/components/showings/showing-meta';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';

/**
 * The showings the viewer is the assigned executor of and has still to run
 * (`getMyShowingsToConduct`) — the same list for an advisor, a SubCity Admin and
 * a City Admin, because execution is an assignment, not a role (D6). Each row
 * opens the field screen, which is where start / code / outcome live.
 */
export function MyShowingsToConduct({ showings }: { showings: ShowingRow[] }) {
  if (showings.length === 0) {
    return (
      <Card className="p-4">
        <p className="text-sm font-semibold text-foreground">Showings to conduct</p>
        <p className="mt-1 text-sm text-muted-foreground">Nothing is assigned to you right now.</p>
      </Card>
    );
  }
  return (
    <Card className="space-y-3 p-4">
      <p className="text-sm font-semibold text-foreground">
        Showings to conduct <span className="font-normal text-muted-foreground">· {showings.length}</span>
      </p>
      <ul className="divide-y divide-border">
        {showings.map((s) => (
          <li key={s.id} className="flex flex-wrap items-center justify-between gap-2 py-2.5">
            <div className="min-w-0">
              <p className="truncate text-sm font-medium text-foreground">{s.listing.title}</p>
              <p className="text-xs text-muted-foreground">
                {formatShowingWhen(s.scheduledAt)} · {s.customer?.name.split(' ')[0] ?? 'Customer'}
              </p>
            </div>
            <div className="flex items-center gap-2">
              {s.status ? <ShowingStatusBadge status={s.status} /> : null}
              <Link href={`/admin/schedule/showings/${s.id}`}>
                <Button size="sm" className="h-9">{s.status === 'in_progress' ? 'Continue' : 'Open'}</Button>
              </Link>
            </div>
          </li>
        ))}
      </ul>
    </Card>
  );
}
