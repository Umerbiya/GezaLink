'use client';

import { useState, useTransition } from 'react';
import { Download, Loader2 } from 'lucide-react';

import { Button } from '@/components/ui/button';
import { billingErrorText } from '@/lib/billing';

/** Runs `load` (a Server Action returning the file) and saves what comes back. UTF-8 with a byte-order mark, so a spreadsheet reads the Amharic names. */
export function CsvButton({
  label,
  load,
}: {
  label: string;
  load: () => Promise<{ error: { message?: string; code?: string } | null; data?: { filename: string; csv: string } | null }>;
}) {
  const [pending, start] = useTransition();
  const [problem, setProblem] = useState<string | null>(null);

  const run = () =>
    start(async () => {
      setProblem(null);
      const res = await load();
      if (res.error || !res.data) return setProblem(billingErrorText(res.error));
      const blob = new Blob(['﻿', res.data.csv], { type: 'text/csv;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = res.data.filename;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
    });

  return (
    <div className="flex flex-col items-start gap-1">
      <Button type="button" variant="outline" onClick={run} disabled={pending}>
        {pending ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : <Download className="h-4 w-4" aria-hidden />} {label}
      </Button>
      {problem ? <p role="alert" className="text-xs text-red-600 dark:text-red-400">{problem}</p> : null}
    </div>
  );
}
