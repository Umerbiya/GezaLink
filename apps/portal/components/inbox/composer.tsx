'use client';

import { useEffect, useMemo, useRef } from 'react';
import { useTranslations } from 'next-intl';
import { ImagePlus, Loader2, SendHorizontal, ShieldAlert, X } from 'lucide-react';
import { detectSafetyHint, MESSAGE_MAX_LENGTH } from '@Gezalink/core-sdk/messaging';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';
import { MESSAGE_MAX_ATTACHMENTS } from '@/lib/inbox';

/**
 * The message box (S5.6): grows with the text, Enter sends and Shift+Enter breaks the line, up to five photos with previews, a character
 * count near the 2,000 limit, and the gentle safety hint (never a block) while the draft holds a phone number or a payment request.
 */
export function Composer({
  value,
  onChange,
  files,
  onFiles,
  onRemoveFile,
  onSend,
  busy,
  inputRef,
}: {
  value: string;
  onChange: (v: string) => void;
  files: File[];
  onFiles: (picked: File[]) => void;
  onRemoveFile: (index: number) => void;
  onSend: () => void;
  busy?: boolean;
  inputRef: React.RefObject<HTMLTextAreaElement | null>;
}) {
  const t = useTranslations('inbox.composer');
  const tHint = useTranslations('inbox.hint');
  const picker = useRef<HTMLInputElement>(null);
  const hint = detectSafetyHint(value);
  const previews = useMemo(() => files.map((f) => URL.createObjectURL(f)), [files]);
  useEffect(() => () => previews.forEach((u) => URL.revokeObjectURL(u)), [previews]);
  const canSend = (value.trim().length > 0 || files.length > 0) && value.length <= MESSAGE_MAX_LENGTH && !busy;
  const left = MESSAGE_MAX_LENGTH - value.length;

  // Grow with the text, to a cap, then scroll inside the box.
  useEffect(() => {
    const el = inputRef.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight, 160)}px`;
  }, [value, inputRef]);

  return (
    <div className="border-t border-border bg-card px-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] pt-2">
      {hint ? (
        <p role="status" className="mb-2 flex items-start gap-2 rounded-lg bg-gold-bg px-3 py-2 text-xs text-gold-text">
          <ShieldAlert className="mt-0.5 size-4 shrink-0" aria-hidden /> {tHint(hint)}
        </p>
      ) : null}
      {files.length > 0 ? (
        <ul className="mb-2 flex gap-2 overflow-x-auto" aria-label={t('photos')}>
          {files.map((f, i) => (
            <li key={`${f.name}-${i}`} className="relative size-16 shrink-0">
              {/* eslint-disable-next-line @next/next/no-img-element -- a local blob preview, not a remote image */}
              <img src={previews[i]} alt={f.name} className="size-16 rounded-lg border border-border object-cover" />
              <button
                type="button"
                onClick={() => onRemoveFile(i)}
                aria-label={t('removePhoto')}
                className="absolute -right-1.5 -top-1.5 grid size-5 place-items-center rounded-full bg-foreground text-background"
              >
                <X className="size-3" aria-hidden />
              </button>
            </li>
          ))}
        </ul>
      ) : null}
      <div className="flex items-end gap-2">
        <input
          ref={picker}
          type="file"
          accept="image/jpeg,image/png,image/webp"
          multiple
          hidden
          onChange={(e) => {
            onFiles(Array.from(e.target.files ?? []));
            e.target.value = '';
          }}
        />
        <Button
          type="button"
          variant="ghost"
          size="icon-touch"
          aria-label={t('attach', { max: MESSAGE_MAX_ATTACHMENTS })}
          disabled={files.length >= MESSAGE_MAX_ATTACHMENTS}
          onClick={() => picker.current?.click()}
        >
          <ImagePlus aria-hidden />
        </Button>
        <Textarea
          ref={inputRef}
          value={value}
          rows={1}
          onChange={(e) => onChange(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
              e.preventDefault();
              if (canSend) onSend();
            }
          }}
          placeholder={t('placeholder')}
          aria-label={t('placeholder')}
          className="max-h-40 min-h-11 flex-1 resize-none"
        />
        <Button type="button" size="icon-touch" aria-label={t('send')} disabled={!canSend} onClick={onSend}>
          {busy ? <Loader2 className="animate-spin" aria-hidden /> : <SendHorizontal aria-hidden />}
        </Button>
      </div>
      {left < 200 ? (
        <p className={`mt-1 text-end text-xs ${left < 0 ? 'text-destructive' : 'text-muted-foreground'}`} aria-live="polite">
          {t('left', { count: left })}
        </p>
      ) : null}
    </div>
  );
}
