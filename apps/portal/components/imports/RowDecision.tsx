'use client';

import { useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { decideImportRowAction } from '@Gezalink/api/modules/imports/actions';

import { Button } from '@/components/ui/button';
import { canApply, importErrorText } from '@/lib/imports-console';

/** Apply or skip one row that needs a decision. "Apply" exists only where the listing may be overwritten (the agency edited a draft). */
export function RowDecision({
  batchId,
  rowId,
  reason,
  decision,
  disabled,
}: {
  batchId: string;
  rowId: string;
  reason: string | null;
  decision: 'apply' | 'skip' | null;
  disabled?: boolean;
}) {
  const router = useRouter();
  const [current, setCurrent] = useState(decision);
  const [message, setMessage] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  const decide = (next: 'apply' | 'skip') => {
    setMessage(null);
    startTransition(async () => {
      const res = await decideImportRowAction({ batch_id: batchId, row_id: rowId, decision: next });
      if (res.error) {
        setMessage(importErrorText(res.error));
        return;
      }
      setCurrent(next);
      router.refresh();
    });
  };

  return (
    <div className="space-y-1">
      <div className="flex flex-wrap items-center gap-2">
        {canApply(reason) ? (
          <Button size="sm" variant={current === 'apply' ? 'default' : 'outline'} disabled={disabled || pending} aria-pressed={current === 'apply'} onClick={() => decide('apply')}>
            Overwrite with the sheet
          </Button>
        ) : null}
        <Button size="sm" variant={current === 'skip' ? 'default' : 'outline'} disabled={disabled || pending} aria-pressed={current === 'skip'} onClick={() => decide('skip')}>
          Leave it alone
        </Button>
        {current ? <span className="text-xs text-muted-foreground">Decided: {current === 'apply' ? 'overwrite' : 'leave alone'}</span> : null}
      </div>
      {message ? (
        <p role="alert" className="text-xs text-destructive">
          {message}
        </p>
      ) : null}
    </div>
  );
}
