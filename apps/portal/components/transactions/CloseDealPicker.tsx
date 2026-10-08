import Link from 'next/link';
import type { CloseCandidatesView } from '@Gezalink/api/actions/agreements';

import { AGREEMENT_STATUS_LABEL, CODE_STATUS_LABEL } from '@/components/agreements/agreement-meta';
import { formatEtb } from '@/components/intake/intake-meta';
import { Lightbox } from '@/components/schedule/field-ui';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';

/**
 * "Which offer is this deal closing?" (stage-3.md Phase 3.5, D10). A deal closes
 * exactly one accepted, non-backup offer, so the closer picks it here before the
 * close form — and sees the evidence the close will attest to: who captured the
 * agreement, whether the signed form is photographed, which numbered form is bound.
 *
 * An offer whose form is not photographed yet cannot be closed (`agreement_not_ready`
 * in SQL); the row says so and links to the agreement instead, where the closer —
 * who is always a capturer — can finish it. A backup-queued offer is listed, never
 * offered: a competing offer holds the reserve.
 */
export function CloseDealPicker({ listingId, data }: { listingId: string; data: CloseCandidatesView }) {
  const open = data.candidates.filter((c) => !c.dealId);

  if (open.length === 0) {
    return (
      <Card className="space-y-2 p-5">
        <p className="font-medium text-foreground">Nothing to close yet</p>
        <p className="text-sm text-muted-foreground">
          A deal closes an <strong>accepted offer</strong>, and this listing has none open. Once an offer is accepted, its Agreement
          is captured at the showing and the deal can be closed from here.
        </p>
      </Card>
    );
  }

  return (
    <ul className="space-y-3">
      {open.map((c) => (
        <li key={c.offerId}>
          <Card className="space-y-3 p-4">
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div className="min-w-0">
                <p className="font-semibold text-foreground">{c.customerName ?? 'Customer'}</p>
                <p className="text-sm text-muted-foreground">
                  {formatEtb(c.amount)}{c.advisorName ? ` · Advisor ${c.advisorName}` : ''}
                </p>
              </div>
              {c.backup ? <Badge variant="outline">Backup — a rival holds the reserve</Badge> : null}
            </div>

            <dl className="grid grid-cols-2 gap-x-3 gap-y-1 text-sm">
              <dt className="text-muted-foreground">Agreement</dt>
              <dd>{c.agreement ? AGREEMENT_STATUS_LABEL[c.agreement.status] : 'Not started'}</dd>
              <dt className="text-muted-foreground">Captured by</dt>
              <dd>{c.agreement?.capturedBy ?? '—'}</dd>
              <dt className="text-muted-foreground">Bound code</dt>
              <dd className="font-mono">
                {c.agreement?.codeSerial ?? '—'}
                {c.agreement?.codeStatus ? (
                  <span className="ml-1.5 font-sans text-xs text-muted-foreground">{CODE_STATUS_LABEL[c.agreement.codeStatus]}</span>
                ) : null}
              </dd>
            </dl>

            {c.agreement?.photoUrl ? <Lightbox images={[c.agreement.photoUrl]} labels={['Signed agreement']} /> : null}

            {c.backup ? null : c.ready ? (
              <Link href={`/admin/listings/${listingId}/close?offerId=${c.offerId}`}>
                <Button className="w-full sm:w-auto">Close this deal</Button>
              </Link>
            ) : (
              <div className="space-y-1.5">
                <p className="text-xs text-muted-foreground">
                  The signed form has not been photographed yet, so this deal cannot close. Finish the agreement first.
                </p>
                <Link href={c.agreement ? `/admin/agreements/${c.agreement.id}` : `/admin/agreements/new?offerId=${c.offerId}`}>
                  <Button variant="outline">{c.agreement ? 'Open the agreement' : 'Start the agreement'}</Button>
                </Link>
              </div>
            )}
          </Card>
        </li>
      ))}
    </ul>
  );
}
