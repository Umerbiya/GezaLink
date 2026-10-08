import Link from 'next/link';
import type { MyAgreementForms } from '@Gezalink/api/domain/agreement-capture';

import { Card } from '@/components/ui/card';
import { AGREEMENT_STATUS_LABEL, CODE_STATUS_LABEL } from './agreement-meta';

const fmt = (iso: string | null) => (iso ? new Date(iso).toLocaleDateString('en-US', { month: 'short', day: 'numeric' }) : '—');

/**
 * "My Agreement Forms" (stage-3.md Phase 3.5, D10 rule 5): the numbered paper forms
 * allocated to the viewer. Each code is a custody record — issued to a named
 * person, bound when its form is photographed, consumed when the deal closes — and
 * the custodian is the one accountable for it, so they see where every one stands:
 * held, on a photographed form awaiting the closer, or used.
 */
export function MyAgreementFormsPanel({ forms }: { forms: MyAgreementForms }) {
  return (
    <Card className="space-y-3 p-4">
      <div className="flex items-baseline justify-between gap-2">
        <p className="text-sm font-semibold text-foreground">My Agreement Forms</p>
        <p className="text-xs text-muted-foreground">
          {forms.counts.allocated} held · {forms.counts.bound} awaiting close · {forms.counts.consumed} used
        </p>
      </div>
      <ul className="divide-y divide-border">
        {forms.rows.map((c) => (
          <li key={c.id} className="flex flex-wrap items-center justify-between gap-2 py-2 text-sm">
            <div className="min-w-0">
              <p className="font-mono font-medium text-foreground">{c.serial}</p>
              {c.agreement ? (
                <Link href={`/admin/agreements/${c.agreement.id}`} className="block truncate text-xs text-primary hover:underline">
                  {c.agreement.listingTitle}
                  {c.agreement.customerName ? ` · ${c.agreement.customerName}` : ''} · {AGREEMENT_STATUS_LABEL[c.agreement.status]}
                </Link>
              ) : (
                <p className="text-xs text-muted-foreground">Allocated {fmt(c.allocatedAt)}</p>
              )}
            </div>
            <span className="text-xs text-muted-foreground">{CODE_STATUS_LABEL[c.status] ?? c.status}</span>
          </li>
        ))}
      </ul>
    </Card>
  );
}
