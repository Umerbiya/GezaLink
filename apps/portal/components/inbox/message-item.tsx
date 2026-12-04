'use client';

import { useLocale, useTranslations } from 'next-intl';
import { AlertCircle, Check, CheckCheck, Clock, Ellipsis, Loader2 } from 'lucide-react';
import type { MessageView } from '@Gezalink/api/modules/engagement';
import { detectSafetyHint, type PendingMessage } from '@Gezalink/core-sdk/messaging';
import { OfferCard } from '@/components/offers/offer-card';
import { ViewingCard } from '@/components/viewings/viewing-card';
import { buttonVariants } from '@/components/ui/button';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { withinEditWindow } from '@/lib/inbox';
import { cn } from '@/lib/utils';
import { messageTime } from './format';

const URL_RE = /(https?:\/\/[^\s<>"']+)/g;

/** Text with its links made clickable. A link is shown and opened, never previewed (spec §1); only http(s) is matched. */
function Linkified({ text }: { text: string }) {
  return (
    <>
      {text.split(URL_RE).map((part, i) =>
        i % 2 === 1 ? (
          <a key={i} href={part} target="_blank" rel="noopener noreferrer nofollow ugc" className="break-all underline underline-offset-2">
            {part}
          </a>
        ) : (
          <span key={i}>{part}</span>
        ),
      )}
    </>
  );
}

export type MessageActions = {
  onEdit: (m: MessageView) => void;
  onDelete: (m: MessageView) => void;
  onHide: (m: MessageView) => void;
  onReport: (m: MessageView) => void;
  onChanged: () => void;
};

/**
 * One line of a thread (S5.6): a text or photo bubble, a system line, or an offer / viewing card rendered from the LIVE record (so it shows
 * its current state, and the buttons that apply to the reader). The menu holds edit and delete for everyone inside the five minutes the
 * server allows, hide for yourself after them, and report on the other side's messages.
 */
export function MessageItem({ m, delivery, actions }: { m: MessageView; delivery: 'sent' | 'seen' | null; actions: MessageActions }) {
  const t = useTranslations('inbox');
  const locale = useLocale();

  if (m.kind === 'system') {
    const key = `system.${m.system_code ?? ''}`;
    return (
      <p className="mx-auto my-2 max-w-md rounded-full bg-muted px-3 py-1 text-center text-xs text-muted-foreground">
        {t.has(key as never) ? t(key as never, m.system_vars as never) : t('system.generic')}
      </p>
    );
  }

  if ((m.kind === 'offer' && m.offer) || (m.kind === 'viewing' && m.viewing)) {
    return (
      <div className="my-2 flex justify-center">
        <div className="w-full max-w-md">
          {m.kind === 'offer' && m.offer ? (
            <OfferCard key={`${m.offer.id}:${m.offer.updated_at}`} offer={m.offer} onChange={actions.onChanged} />
          ) : m.viewing ? (
            <ViewingCard key={`${m.viewing.id}:${m.viewing.updated_at}`} viewing={m.viewing} onChange={actions.onChanged} />
          ) : null}
          <p className={cn('mt-1 text-xs text-muted-foreground', m.mine ? 'text-end' : 'text-start')}>{messageTime(m.created_at, locale)}</p>
        </div>
      </div>
    );
  }

  const mine = m.mine;
  const hint = !mine ? detectSafetyHint(m.body) : null;
  const canEdit = mine && !m.deleted && m.kind === 'text' && withinEditWindow(m.created_at);
  const canDeleteAll = mine && !m.deleted && withinEditWindow(m.created_at);

  return (
    <div className={cn('group my-1 flex items-end gap-1', mine ? 'flex-row-reverse' : 'flex-row')}>
      <div className={cn('max-w-[min(34rem,85%)] min-w-0', mine ? 'items-end' : 'items-start')}>
        <div
          className={cn(
            'rounded-2xl px-3.5 py-2 text-sm leading-relaxed [overflow-wrap:anywhere]',
            mine ? 'rounded-ee-md bg-brand text-white' : 'rounded-es-md bg-muted text-foreground',
            m.deleted && 'bg-transparent italic text-muted-foreground ring-1 ring-border',
          )}
        >
          {m.deleted ? (
            t('deleted')
          ) : (
            <>
              {m.attachments.length > 0 ? (
                <ul className={cn('grid gap-1', m.attachments.length > 1 ? 'grid-cols-2' : 'grid-cols-1', m.body && 'mb-2')}>
                  {m.attachments.map((a) =>
                    a.url ? (
                      <li key={a.key}>
                        <a href={a.url} target="_blank" rel="noopener noreferrer">
                          {/* eslint-disable-next-line @next/next/no-img-element -- a short-lived presigned URL of a private photo */}
                          <img src={a.url} alt={t('photoAlt')} loading="lazy" className="max-h-64 w-full rounded-lg object-cover" />
                        </a>
                      </li>
                    ) : (
                      <li key={a.key} className="grid h-24 place-items-center rounded-lg bg-background/20 text-xs">{t('photoUnavailable')}</li>
                    ),
                  )}
                </ul>
              ) : null}
              {m.body ? <p className="whitespace-pre-wrap"><Linkified text={m.body} /></p> : null}
            </>
          )}
        </div>
        {hint ? <p className="mt-1 text-xs text-gold-text">{t(`hint.${hint}` as never)}</p> : null}
        <p className={cn('mt-0.5 flex items-center gap-1 px-1 text-[11px] text-muted-foreground', mine && 'justify-end')}>
          <time dateTime={m.created_at}>{messageTime(m.created_at, locale)}</time>
          {m.edited_at && !m.deleted ? <span>· {t('edited')}</span> : null}
          {mine && delivery ? (
            <span className="inline-flex items-center gap-0.5" aria-label={t(`delivery.${delivery}`)}>
              {delivery === 'seen' ? <CheckCheck className="size-3.5 text-brand-text" aria-hidden /> : <Check className="size-3.5" aria-hidden />}
              <span>{t(`delivery.${delivery}`)}</span>
            </span>
          ) : null}
        </p>
      </div>
      {!m.deleted ? (
        <DropdownMenu>
          <DropdownMenuTrigger
            aria-label={t('messageMenu')}
            className={cn(buttonVariants({ variant: 'ghost', size: 'icon-sm' }), 'opacity-0 focus-visible:opacity-100 group-hover:opacity-100 data-[popup-open]:opacity-100 max-lg:opacity-60')}
          >
            <Ellipsis aria-hidden />
          </DropdownMenuTrigger>
          <DropdownMenuContent align={mine ? 'end' : 'start'}>
            {canEdit ? <DropdownMenuItem onClick={() => actions.onEdit(m)}>{t('menu.edit')}</DropdownMenuItem> : null}
            {canDeleteAll ? <DropdownMenuItem onClick={() => actions.onDelete(m)}>{t('menu.deleteForAll')}</DropdownMenuItem> : null}
            <DropdownMenuItem onClick={() => actions.onHide(m)}>{t('menu.hide')}</DropdownMenuItem>
            {!mine ? <DropdownMenuItem onClick={() => actions.onReport(m)}>{t('menu.report')}</DropdownMenuItem> : null}
          </DropdownMenuContent>
        </DropdownMenu>
      ) : null}
    </div>
  );
}

/** A message the person sent that the server has not confirmed: sending (spinner), or failed with Retry and Discard. */
export function PendingItem({ p, onRetry, onDiscard }: { p: PendingMessage; onRetry: () => void; onDiscard: () => void }) {
  const t = useTranslations('inbox');
  const tAll = useTranslations();
  const locale = useLocale();
  const failed = p.state === 'failed';
  const errKey = `inbox.errors.${p.error ?? 'generic'}`;
  return (
    <div className="my-1 flex flex-row-reverse">
      <div className="max-w-[min(34rem,85%)] min-w-0">
        <div className={cn('rounded-2xl rounded-ee-md px-3.5 py-2 text-sm leading-relaxed [overflow-wrap:anywhere]', failed ? 'bg-destructive/10 text-foreground ring-1 ring-destructive/40' : 'bg-brand/70 text-white')}>
          {p.local_images.length > 0 ? <p className="mb-1 text-xs opacity-80">{t('pendingPhotos', { count: p.local_images.length })}</p> : null}
          {p.body ? <p className="whitespace-pre-wrap">{p.body}</p> : null}
        </div>
        <p className="mt-0.5 flex flex-wrap items-center justify-end gap-x-2 gap-y-0.5 px-1 text-[11px] text-muted-foreground" role={failed ? 'alert' : undefined}>
          {failed ? (
            <>
              <span className="inline-flex items-center gap-1 text-destructive"><AlertCircle className="size-3.5" aria-hidden />{tAll.has(errKey as never) ? tAll(errKey as never) : t('failed')}</span>
              <button type="button" onClick={onRetry} className="font-semibold text-foreground underline underline-offset-2">{t('retry')}</button>
              <button type="button" onClick={onDiscard} className="underline underline-offset-2">{t('discard')}</button>
            </>
          ) : (
            <span className="inline-flex items-center gap-1">
              {p.state === 'queued' ? <Clock className="size-3.5" aria-hidden /> : <Loader2 className="size-3.5 animate-spin" aria-hidden />}
              {t(p.state === 'queued' ? 'delivery.queued' : 'delivery.sending')}
              <time dateTime={p.created_at} className="sr-only">{messageTime(p.created_at, locale)}</time>
            </span>
          )}
        </p>
      </div>
    </div>
  );
}
