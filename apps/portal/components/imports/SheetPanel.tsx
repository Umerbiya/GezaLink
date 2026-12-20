'use client';

import { useRef, useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { downloadImportTemplateAction, uploadImportSheetAction } from '@Gezalink/api/modules/imports/actions';

import { Button } from '@/components/ui/button';
import { importErrorText, problemText } from '@/lib/imports-console';

interface Staged {
  fatal: boolean;
  rejected: { row_number: number; errors: unknown[] }[];
  problems: { code: string; message: string; column?: string }[];
}

/** Step two: the template and the sheet. Uploading a sheet is the dry run: it classifies every row and writes nothing to any listing. */
export function SheetPanel({ batchId, fileName, disabled }: { batchId: string; fileName: string | null; disabled: boolean }) {
  const router = useRouter();
  const input = useRef<HTMLInputElement>(null);
  const [message, setMessage] = useState<{ tone: 'ok' | 'error'; text: string } | null>(null);
  const [staged, setStaged] = useState<Staged | null>(null);
  const [uploading, startUpload] = useTransition();
  const [fetching, startFetch] = useTransition();

  const template = () => {
    setMessage(null);
    startFetch(async () => {
      const res = await downloadImportTemplateAction();
      if (res.error) {
        setMessage({ tone: 'error', text: importErrorText(res.error) });
        return;
      }
      const bytes = Uint8Array.from(atob(res.data.base64), (c) => c.charCodeAt(0));
      const url = URL.createObjectURL(new Blob([bytes], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }));
      const a = document.createElement('a');
      a.href = url;
      a.download = res.data.file_name;
      a.click();
      URL.revokeObjectURL(url);
    });
  };

  const upload = () => {
    const file = input.current?.files?.[0];
    if (!file) {
      setMessage({ tone: 'error', text: importErrorText({ code: 'VALIDATION_ERROR', message: 'invalid_input' }) });
      return;
    }
    setMessage(null);
    setStaged(null);
    const form = new FormData();
    form.set('batch_id', batchId);
    form.set('file', file);
    form.set('replace', 'true');
    startUpload(async () => {
      const res = await uploadImportSheetAction(form);
      if (res.error) {
        setMessage({ tone: 'error', text: importErrorText(res.error) });
        return;
      }
      const data = res.data as unknown as Staged;
      setStaged(data);
      setMessage(
        data.fatal
          ? { tone: 'error', text: 'This sheet cannot be used. Nothing was saved.' }
          : { tone: 'ok', text: 'The sheet was read. Check the rows below before you import.' },
      );
      if (input.current) input.current.value = '';
      router.refresh();
    });
  };

  return (
    <section className="space-y-3 rounded-xl border border-border bg-card p-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-sm font-semibold text-foreground">The sheet</h2>
          <p className="text-sm text-muted-foreground">
            {fileName ? `Last read: ${fileName}. ` : 'No sheet yet. '}
            Reading a sheet only shows what would happen. English and Amharic are kept as two separate fields.
          </p>
        </div>
        <Button variant="outline" size="sm" onClick={template} disabled={fetching}>
          {fetching ? 'Preparing…' : 'Download the template'}
        </Button>
      </div>

      {disabled ? (
        <p className="text-sm text-muted-foreground">This import can no longer be changed, so a new sheet cannot be uploaded.</p>
      ) : (
        <div className="flex flex-wrap items-center gap-2">
          <input
            ref={input}
            type="file"
            accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
            aria-label="Sheet file"
            className="block text-sm file:mr-3 file:rounded-md file:border file:border-border file:bg-background file:px-3 file:py-1.5 file:text-sm"
          />
          <Button size="sm" onClick={upload} disabled={uploading}>
            {uploading ? 'Reading…' : fileName ? 'Replace the sheet' : 'Read the sheet'}
          </Button>
        </div>
      )}

      {message ? (
        <p role={message.tone === 'error' ? 'alert' : 'status'} className={message.tone === 'error' ? 'text-sm text-destructive' : 'text-sm text-emerald-700 dark:text-emerald-300'}>
          {message.text}
        </p>
      ) : null}

      {staged && staged.problems.length > 0 ? (
        <ul className="list-disc space-y-1 pl-5 text-sm text-foreground">
          {staged.problems.map((p, i) => (
            <li key={i}>{p.message}</li>
          ))}
        </ul>
      ) : null}
      {staged && staged.rejected.length > 0 ? (
        <div className="space-y-1 text-sm">
          <p className="font-medium text-foreground">
            {staged.rejected.length} row{staged.rejected.length === 1 ? '' : 's'} could not be read at all (no usable reference), so they are not listed below:
          </p>
          <ul className="list-disc space-y-0.5 pl-5 text-muted-foreground">
            {staged.rejected.slice(0, 20).map((r) => (
              <li key={r.row_number}>
                Row {r.row_number}: {r.errors.map(problemText).join('; ')}
              </li>
            ))}
            {staged.rejected.length > 20 ? <li>and {staged.rejected.length - 20} more</li> : null}
          </ul>
        </div>
      ) : null}
    </section>
  );
}
