import { CheckCircle2, AlertTriangle, XCircle, BadgeCheck, ShieldCheck } from 'lucide-react';

import { Badge } from '@/components/ui/badge';
import { checkSummaryLabel, queueAge, trustBadges } from '@/lib/moderation';
import { cn } from '@/lib/utils';

/** pass / warn / fail counts of the newest check run, as three small pills. A listing nobody has checked says so. */
export function CheckPills({ checks }: { checks: { pass: number; warn: number; fail: number } }) {
  const total = checks.pass + checks.warn + checks.fail;
  if (total === 0) return <span className="text-xs text-muted-foreground">Not checked</span>;
  return (
    <div className="flex items-center gap-1.5" title={checkSummaryLabel(checks)} aria-label={checkSummaryLabel(checks)}>
      <Pill n={checks.pass} tone="pass" />
      <Pill n={checks.warn} tone="warn" />
      <Pill n={checks.fail} tone="fail" />
    </div>
  );
}

const PILL = {
  pass: { Icon: CheckCircle2, on: 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400' },
  warn: { Icon: AlertTriangle, on: 'bg-amber-500/10 text-amber-600 dark:text-amber-400' },
  fail: { Icon: XCircle, on: 'bg-red-500/10 text-red-600 dark:text-red-400' },
} as const;

function Pill({ n, tone }: { n: number; tone: keyof typeof PILL }) {
  const { Icon, on } = PILL[tone];
  return (
    <span
      className={cn(
        'inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-xs font-medium tabular-nums',
        n > 0 ? on : 'bg-muted text-muted-foreground/60',
      )}
    >
      <Icon className="h-3 w-3" aria-hidden />
      {n}
      <span className="sr-only">{tone}</span>
    </span>
  );
}

/** The lister's derived trust badges (verified kinds -> names). Nothing shown means none earned. */
export function TrustBadgeList({ kinds }: { kinds: readonly string[] }) {
  const names = trustBadges(kinds);
  if (names.length === 0) return <span className="text-xs text-muted-foreground">No verification</span>;
  return (
    <div className="flex flex-wrap gap-1">
      {names.map((n) => (
        <Badge
          key={n}
          variant="outline"
          className={cn(
            'gap-1 font-medium',
            n === 'Phone verified'
              ? 'border-border text-muted-foreground'
              : 'border-sky-500/30 bg-sky-500/10 text-sky-700 dark:text-sky-300',
          )}
        >
          {n === 'Phone verified' ? <ShieldCheck data-icon="inline-start" /> : <BadgeCheck data-icon="inline-start" />}
          {n}
        </Badge>
      ))}
    </div>
  );
}

const AGE_TONE = {
  ok: 'text-muted-foreground',
  slow: 'text-amber-600 dark:text-amber-400',
  late: 'text-red-600 dark:text-red-400 font-semibold',
} as const;

/** How long it has waited (or, on a decided tab, how long ago it was decided), tinted once it is slow. */
export function Age({ since, suffix, tinted = true }: { since: string; suffix?: string; tinted?: boolean }) {
  const { label, tone } = queueAge(since);
  return (
    <span className={cn('text-sm tabular-nums whitespace-nowrap', tinted ? AGE_TONE[tone] : AGE_TONE.ok)} title={new Date(since).toLocaleString('en-GB')}>
      {label}
      {suffix && label !== 'just now' ? ` ${suffix}` : ''}
    </span>
  );
}
