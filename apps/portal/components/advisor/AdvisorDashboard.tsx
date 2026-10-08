import Link from 'next/link';
import type { AdvisorDashboard as AdvisorDashboardData } from '@Gezalink/api/domain/advisor-queues';
import { Card, CardContent } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import {
  ArrowRight, CalendarClock, CalendarCheck, CheckCircle2, Footprints, Inbox, PhoneCall, Search, Tag, UserPlus,
} from 'lucide-react';
import { SLA_CLASSES } from '@/components/intake/intake-meta';
import { bucketDashboard, type Bucket, type BucketKey, type BucketRow } from './advisor-meta';

/**
 * The advisor's dashboard body (stage-3.md Phase 3.3): *who needs help, what's
 * next*. One bucket per kind of work, each row a link into the screen that
 * clears it — the requirement workspace tab for requirement work, the field
 * showing screen for a visit the advisor will run.
 *
 */

const ROWS_SHOWN = 6;

const BUCKET_ICON: Record<BucketKey, React.ComponentType<{ className?: string }>> = {
  needs_first_contact: UserPlus,
  needs_matching: Search,
  conducting: Footprints,
  delegated: CalendarClock,
  showings_upcoming: CalendarCheck,
  offer_awaiting_customer: Tag,
  offer_awaiting_property: Tag,
  follow_up_due: PhoneCall,
};

const FLAG_CLASS = {
  red: SLA_CLASSES.breached,
  amber: SLA_CLASSES.warning,
  muted: SLA_CLASSES.normal,
} as const;

function fmtWhen(d: Date | null): string | null {
  if (!d) return null;
  return new Date(d).toLocaleString(undefined, { weekday: 'short', hour: '2-digit', minute: '2-digit' });
}

function Row({ row }: { row: BucketRow }) {
  const when = fmtWhen(row.at);
  return (
    <li>
      <Link
        href={row.href}
        className="-mx-2 flex items-center justify-between gap-3 rounded-lg px-2 py-1.5 hover:bg-muted/50"
      >
        <div className="min-w-0">
          <p className="truncate text-sm text-foreground">{row.title}</p>
          <p className="truncate text-xs text-muted-foreground">
            {when ? `${when} · ` : ''}
            {row.subtitle}
          </p>
        </div>
        {row.flag && (
          <Badge variant="outline" className={`shrink-0 font-medium ${FLAG_CLASS[row.flag.tone]}`}>
            {row.flag.label}
          </Badge>
        )}
      </Link>
    </li>
  );
}

function BucketCard({ bucket }: { bucket: Bucket }) {
  const Icon = BUCKET_ICON[bucket.key];
  const shown = bucket.rows.slice(0, ROWS_SHOWN);
  const hidden = bucket.rows.length - shown.length;
  return (
    <Card className="border-border bg-card shadow-none" data-bucket={bucket.key}>
      <CardContent className="p-4">
        <h2 className="mb-3 flex items-center gap-2 text-sm font-semibold text-foreground">
          <Icon className="h-4 w-4 text-muted-foreground" />
          {bucket.title}
          <span className="text-xs font-normal text-muted-foreground">({bucket.rows.length})</span>
        </h2>
        {bucket.rows.length === 0 ? (
          <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
            <CheckCircle2 className="h-3.5 w-3.5 text-emerald-500" /> Nothing here. {bucket.hint}
          </p>
        ) : (
          <ul className="space-y-1">
            {shown.map((row) => (
              <Row key={row.key} row={row} />
            ))}
          </ul>
        )}
        {hidden > 0 && bucket.seeAllHref && (
          <Link
            href={bucket.seeAllHref}
            className="mt-3 inline-flex items-center gap-1 text-xs font-medium text-primary hover:underline"
          >
            {hidden} more <ArrowRight className="h-3 w-3" />
          </Link>
        )}
      </CardContent>
    </Card>
  );
}

function Tile({ label, value, href }: { label: string; value: number; href: string }) {
  return (
    <Link href={href}>
      <Card className="h-full border-border bg-card shadow-none transition-colors hover:bg-muted/30">
        <CardContent className="p-3.5">
          <p className="text-2xl font-bold tabular-nums text-foreground">{value.toLocaleString()}</p>
          <p className="mt-0.5 text-xs text-muted-foreground">{label}</p>
        </CardContent>
      </Card>
    </Link>
  );
}

export function AdvisorDashboard({ data }: { data: AdvisorDashboardData }) {
  const { cards } = data;
  const buckets = bucketDashboard(data);
  const total = buckets.reduce((n, b) => n + b.rows.length, 0);

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <Tile label="Live requirements" value={cards.live} href="/admin/requirements" />
        <Tile label="Showings I'm conducting" value={cards.showingsConducting} href="/admin/showings" />
        <Tile label="Offers needing me" value={cards.offersNeedingAction} href="/admin/offers" />
        <Tile label="Follow-ups due" value={cards.followUpsDue} href="/admin/follow-ups" />
      </div>

      {total === 0 && (
        <Card className="border-dashed border-border bg-card shadow-none">
          <CardContent className="flex flex-col items-center gap-2 p-8 text-center">
            <Inbox className="h-8 w-8 text-muted-foreground" />
            <p className="text-sm font-medium text-foreground">You&apos;re all caught up</p>
            <p className="text-xs text-muted-foreground">
              {cards.live === 0
                ? 'Requirements land here the moment intake assigns one to you.'
                : `${cards.live} live requirement${cards.live === 1 ? ' is' : 's are'} moving with nothing waiting on you.`}
              {cards.paused > 0 ? ` ${cards.paused} paused.` : ''}
            </p>
          </CardContent>
        </Card>
      )}

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        {buckets.map((bucket) => (
          <BucketCard key={bucket.key} bucket={bucket} />
        ))}
      </div>
    </div>
  );
}
