'use client';

import { useEffect, useState } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import { useQuery } from '@tanstack/react-query';
import { MessageSquare, Search } from 'lucide-react';
import { listConversationsAction } from '@Gezalink/api/modules/engagement/actions';
import type { ConversationView } from '@Gezalink/api/modules/engagement';
import { resolveMediaUrl } from '@Gezalink/api/media-url';
import { unreadBadgeText } from '@Gezalink/core-sdk/messaging';
import { Link, usePathname } from '@/i18n/navigation';
import { Avatar, AvatarFallback, AvatarImage } from '@/components/ui/avatar';
import { buttonVariants } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Skeleton } from '@/components/ui/skeleton';
import { chatErrorKey } from '@/lib/chat-errors';
import { INBOX_BOXES, POLL_MS, threadHref, type InboxBoxName } from '@/lib/inbox';
import { cn } from '@/lib/utils';
import { initials, listTime } from './format';

/**
 * The inbox list (S5.6, spec `engagement.md` §1): tabs All / Buying & renting / My listings / Archived, search by listing title or person,
 * a row per thread with the other person, the listing, the last line, the time and an unread count. It lives in the inbox layout, so it
 * keeps its tab, its search and its scroll while a thread opens beside it (desktop) or replaces it (a phone).
 */
export function ThreadList() {
  const t = useTranslations('inbox');
  const locale = useLocale();
  const pathname = usePathname();
  const activeId = pathname.startsWith('/inbox/') ? pathname.slice('/inbox/'.length).split('/')[0] : null;
  const [box, setBox] = useState<InboxBoxName>('all');
  const [text, setText] = useState('');
  const [q, setQ] = useState('');

  useEffect(() => {
    const id = window.setTimeout(() => setQ(text.trim()), 300);
    return () => window.clearTimeout(id);
  }, [text]);

  const list = useQuery({
    queryKey: ['inbox', 'list', box, q],
    queryFn: async () => {
      const res = await listConversationsAction({ box, q: q || undefined, limit: 50 });
      if (res.error) throw new Error(chatErrorKey(res.error));
      return res.data.items;
    },
    refetchInterval: POLL_MS.list,
    staleTime: 5_000,
    placeholderData: (prev) => prev,
  });

  const items = list.data ?? [];
  return (
    <section aria-label={t('listLabel')} className="flex h-full min-h-0 flex-col">
      <div className="space-y-3 border-b border-border p-3">
        <div className="relative">
          <Search className="pointer-events-none absolute start-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
          <Input
            type="search"
            value={text}
            onChange={(e) => setText(e.target.value)}
            placeholder={t('searchPlaceholder')}
            aria-label={t('searchLabel')}
            className="ps-9"
            maxLength={100}
          />
        </div>
        <div role="group" aria-label={t('boxesLabel')} className="flex flex-wrap gap-1.5">
          {INBOX_BOXES.map((b) => (
            <button
              key={b}
              type="button"
              aria-pressed={b === box}
              onClick={() => setBox(b)}
              className={cn(buttonVariants({ variant: b === box ? 'secondary' : 'ghost', size: 'sm' }), 'font-medium')}
            >
              {t(`boxes.${b}`)}
            </button>
          ))}
        </div>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto">
        {list.isPending ? (
          <ul className="space-y-1 p-2" aria-busy="true">
            {[0, 1, 2, 3].map((i) => (
              <li key={i} className="flex items-center gap-3 p-2"><Skeleton className="size-11 rounded-full" /><Skeleton className="h-10 flex-1" /></li>
            ))}
          </ul>
        ) : list.isError ? (
          <div role="alert" className="p-6 text-center text-sm text-muted-foreground">
            <p>{t('listError')}</p>
            <button type="button" onClick={() => void list.refetch()} className={cn(buttonVariants({ variant: 'outline', size: 'md' }), 'mt-3')}>{t('retry')}</button>
          </div>
        ) : items.length === 0 ? (
          <div className="px-6 py-12 text-center">
            <MessageSquare className="mx-auto size-8 text-muted-foreground" aria-hidden />
            <p className="mt-3 text-sm font-medium">{q ? t('emptySearchTitle') : t(`empty.${box}.title`)}</p>
            <p className="mt-1 text-sm text-muted-foreground">{q ? t('emptySearchBody') : t(`empty.${box}.body`)}</p>
            {!q && box !== 'archived' ? (
              <Link href="/listings" className={cn(buttonVariants({ size: 'md' }), 'mt-4')}>{t('browse')}</Link>
            ) : null}
          </div>
        ) : (
          <ul>
            {items.map((c) => (
              <li key={c.id}>
                <Row c={c} active={c.id === activeId} locale={locale} />
              </li>
            ))}
          </ul>
        )}
      </div>
    </section>
  );
}

function Row({ c, active, locale }: { c: ConversationView; active: boolean; locale: string }) {
  const t = useTranslations('inbox');
  const badge = unreadBadgeText(c.unread_count);
  const avatar = c.counterpart.avatar ? resolveMediaUrl(c.counterpart.avatar) : null;
  const last = c.last_message;
  const preview = !last
    ? ''
    : last.deleted
      ? t('preview.deleted')
      : last.kind === 'text'
        ? (last.body ?? '')
        : last.kind === 'image'
          ? (last.body ? `${t('preview.photo')} · ${last.body}` : t('preview.photo'))
          : t(`preview.${last.kind}`);
  return (
    <Link
      href={threadHref(c.id)}
      aria-current={active ? 'page' : undefined}
      className={cn(
        'flex items-start gap-3 border-b border-border/60 px-3 py-3 transition-colors hover:bg-muted/60 focus-visible:bg-muted/60 focus-visible:outline-none',
        active && 'bg-brand-light/60',
      )}
    >
      <Avatar size="lg" className="mt-0.5 size-11">
        {avatar ? <AvatarImage src={avatar} alt="" /> : null}
        <AvatarFallback>{initials(c.counterpart.name)}</AvatarFallback>
      </Avatar>
      <span className="min-w-0 flex-1">
        <span className="flex items-baseline justify-between gap-2">
          <span className={cn('truncate text-sm', badge ? 'font-bold' : 'font-semibold')}>{c.counterpart.name}</span>
          {last ? <time dateTime={last.at} className="shrink-0 text-xs text-muted-foreground">{listTime(last.at, locale)}</time> : null}
        </span>
        <span className="block truncate text-xs text-muted-foreground">{c.listing.title} · {c.listing.reference_number}</span>
        <span className="mt-0.5 flex items-center gap-2">
          <span className={cn('block min-w-0 flex-1 truncate text-sm', badge ? 'font-medium text-foreground' : 'text-muted-foreground')}>
            {preview}
          </span>
          {badge ? (
            <span className="grid min-w-5 shrink-0 place-items-center rounded-full bg-brand px-1.5 text-[11px] font-bold leading-5 text-white" aria-label={t('unreadCount', { count: c.unread_count })}>
              {badge}
            </span>
          ) : null}
          {c.muted ? <span className="shrink-0 text-xs text-muted-foreground">{t('mutedTag')}</span> : null}
        </span>
      </span>
    </Link>
  );
}
