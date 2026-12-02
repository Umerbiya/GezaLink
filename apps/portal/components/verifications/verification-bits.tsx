import { CheckCircle2, AlertTriangle, XCircle, HelpCircle } from 'lucide-react';

import { Badge } from '@/components/ui/badge';
import { cn } from '@/lib/utils';
import { endsLabel, nameMatchMeta } from '@/lib/verifications';

const TONE_CLASS = {
  ok: 'text-emerald-700 dark:text-emerald-300',
  warn: 'text-amber-700 dark:text-amber-300',
  bad: 'text-red-700 dark:text-red-300',
  muted: 'text-muted-foreground',
} as const;

const ICON = { ok: CheckCircle2, warn: AlertTriangle, bad: XCircle, muted: HelpCircle } as const;

/** How the name on the document compares with the account. A reading aid: the moderator decides. */
export function NameMatch({ match }: { match: string }) {
  const meta = nameMatchMeta(match);
  const Icon = ICON[meta.tone];
  return (
    <span className={cn('inline-flex items-center gap-1 text-xs font-medium', TONE_CLASS[meta.tone])} title={meta.hint}>
      <Icon className="h-3.5 w-3.5" aria-hidden />
      {meta.label}
    </span>
  );
}

/** When the document ends, tinted when it is close or past. */
export function EndsIn({ expiresOn }: { expiresOn: string | null }) {
  const { text, tone } = endsLabel(expiresOn);
  return (
    <span
      className={cn(
        'text-sm tabular-nums',
        tone === 'past' ? 'text-red-700 dark:text-red-300' : tone === 'soon' ? 'text-amber-700 dark:text-amber-300' : 'text-muted-foreground',
      )}
      title={expiresOn ?? undefined}
    >
      {text}
    </span>
  );
}

/** Marks a document that follows an earlier rejected or revoked one from the same person. */
export function ResubmissionFlag() {
  return (
    <Badge variant="outline" className="border-amber-500/30 bg-amber-500/10 text-amber-700 dark:text-amber-300">
      Resubmitted
    </Badge>
  );
}
