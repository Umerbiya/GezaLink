'use client';

import { ListingRefText } from '@/components/listing-ref-text';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, Ellipsis, Loader2 } from 'lucide-react';
import { toast } from 'sonner';
import {
  blockUserAction,
  deleteMessageAction,
  editMessageAction,
  getConversationAction,
  hideMessageAction,
  listMessagesAction,
  markReadAction,
  reportMessageAction,
  sendMessageAction,
  setArchivedAction,
  setMutedAction,
  unblockUserAction,
} from '@Gezalink/api/modules/engagement/actions';
import type { ConversationHeader, MessageView } from '@Gezalink/api/modules/engagement';
import { resolveMediaUrl } from '@Gezalink/api/media-url';
import {
  deliveryOf,
  isTransientSendError,
  mergeMessages,
  MESSAGE_REPORT_REASONS,
  phraseText,
  reconcilePending,
  retryDelayMs,
  STARTER_PROMPTS,
  withDaySeparators,
  type InboxLocale,
  type MessageReportReason,
  type PendingMessage,
} from '@Gezalink/core-sdk/messaging';
import { Link, useRouter } from '@/i18n/navigation';
import { Avatar, AvatarFallback, AvatarImage } from '@/components/ui/avatar';
import { Button, buttonVariants } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { Skeleton } from '@/components/ui/skeleton';
import { Textarea } from '@/components/ui/textarea';
import { chatErrorKey } from '@/lib/chat-errors';
import { imageProblem, MESSAGE_MAX_ATTACHMENTS, newClientId, POLL_MS, refreshInbox } from '@/lib/inbox';
import { cn, formatEtb, priceUnitForPurpose } from '@/lib/utils';
import { Composer } from './composer';
import { CounterpartBadges } from './counterpart-badges';
import { dayText, initials } from './format';
import { MessageItem, PendingItem } from './message-item';
import { QuickReplies } from './quick-replies';
import { UploadError, uploadAttachment } from './upload';

const MAX_AUTO_RETRIES = 3;

type Dialogs = { kind: 'block' } | { kind: 'report'; message: MessageView } | null;
type Fail = { code?: string; message?: string };

/** The bare code a failed call carries (a thrown upload error, or an action's `{ message }`). */
const codeOf = (e: unknown): string => (e instanceof UploadError ? e.message : ((e as Fail | null)?.message ?? 'network_error'));

/**
 * One conversation (S5.6, spec `engagement.md` §1 "Professional UX requirements"): the listing and the other person in the header (name,
 * avatar, trust badges, "Responds quickly", never a phone number), the messages with day separators, offer and viewing cards rendered
 * from their live records, a delivery state under your own messages (sending, sent, seen, or failed with Retry), quick replies for a
 * lister and starter prompts for a seeker, and a composer with photos.
 *
 * The thread refetches on the realtime event the header's connection receives (`InboxLink`) and on a slow interval as a safety net. A
 * message is sent with a `client_id`, so a retry (by hand, or the automatic ones after a lost connection) is one message on the server.
 */
export function ThreadView({ id }: { id: string }) {
  const t = useTranslations('inbox');
  const tAll = useTranslations();
  const locale = useLocale();
  const lang: InboxLocale = locale === 'am' ? 'am' : 'en';
  const router = useRouter();
  const qc = useQueryClient();

  const header = useQuery({
    queryKey: ['inbox', 'thread', id],
    queryFn: async () => {
      const res = await getConversationAction({ id });
      if (res.error) throw res.error;
      return res.data;
    },
    refetchInterval: POLL_MS.thread,
    retry: false,
  });
  const latest = useQuery({
    queryKey: ['inbox', 'messages', id],
    queryFn: async () => {
      const res = await listMessagesAction({ conversation_id: id, limit: 50 });
      if (res.error) throw res.error;
      return res.data;
    },
    refetchInterval: POLL_MS.thread,
    retry: false,
  });

  const [older, setOlder] = useState<MessageView[]>([]);
  const [olderMore, setOlderMore] = useState<boolean | null>(null);
  const [loadingOlder, setLoadingOlder] = useState(false);
  const [hidden, setHidden] = useState<Set<string>>(new Set());
  const [pending, setPending] = useState<PendingMessage[]>([]);
  const [draft, setDraft] = useState('');
  const [files, setFiles] = useState<File[]>([]);
  const [editing, setEditing] = useState<{ id: string; text: string } | null>(null);
  const [dialog, setDialog] = useState<Dialogs>(null);
  const [reason, setReason] = useState<MessageReportReason>('spam');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);

  const input = useRef<HTMLTextAreaElement | null>(null);
  const scroller = useRef<HTMLDivElement>(null);
  const stick = useRef(true);
  const filesOf = useRef(new Map<string, File[]>());
  const keysOf = useRef(new Map<string, string[]>());
  const markedSeq = useRef(0);
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);

  const say = useCallback(
    (e: Fail | null | undefined) => {
      const key = chatErrorKey(e);
      return tAll.has(key as never) ? tAll(key as never) : tAll('inbox.errors.generic' as never);
    },
    [tAll],
  );

  const head: ConversationHeader | undefined = header.data;
  const messages = useMemo(
    () => mergeMessages(older, latest.data?.items ?? []).filter((m) => !hidden.has(m.id)),
    [older, latest.data, hidden],
  );
  const shownPending = useMemo(() => reconcilePending(messages, pending), [messages, pending]);
  const hasEarlier = olderMore ?? latest.data?.has_more ?? false;
  const rows = useMemo(() => withDaySeparators(messages, new Date()), [messages]);
  const lastMineSeq = useMemo(() => [...messages].reverse().find((m) => m.mine && !m.deleted)?.seq ?? 0, [messages]);

  const refreshAll = useCallback(() => void refreshInbox(qc), [qc]);

  /** Puts a server message into the cached page, replacing the copy it already has. */
  const upsert = useCallback(
    (m: MessageView) => {
      qc.setQueryData<{ items: MessageView[]; has_more: boolean }>(['inbox', 'messages', id], (prev) => ({
        has_more: prev?.has_more ?? false,
        items: mergeMessages(prev?.items ?? [], [m]),
      }));
      setOlder((prev) => prev.map((o) => (o.id === m.id ? m : o)));
    },
    [qc, id],
  );

  // ----- reading ------------------------------------------------------------------------------

  // The read pointer follows what the reader has seen: the newest message of the other side, while the tab is visible.
  useEffect(() => {
    if (!head || !latest.data || document.visibilityState !== 'visible') return;
    const newestIncoming = [...messages].reverse().find((m) => !m.mine && m.kind !== 'system');
    if (!newestIncoming || newestIncoming.seq <= head.read_seq || newestIncoming.seq <= markedSeq.current) return;
    markedSeq.current = newestIncoming.seq;
    void markReadAction({ conversation_id: id, message_id: newestIncoming.id }).then((res) => {
      if (res.error) {
        markedSeq.current = 0;
        return;
      }
      // the read pointer changes the badge, the list and the header, never the messages: the badge clears now, the rest when the thread is quiet
      void qc.invalidateQueries({ queryKey: ['inbox', 'unread'] });
      void refreshInbox(qc, { messages: false });
    });
  }, [head, latest.data, messages, id, qc]);

  // Stay at the bottom while the reader is there (or when they send); never yank them away from older messages they are reading.
  const onScroll = () => {
    const el = scroller.current;
    if (el) stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < 120;
  };
  useLayoutEffect(() => {
    const el = scroller.current;
    if (el && stick.current) el.scrollTop = el.scrollHeight;
  }, [messages.length, shownPending.length, head?.id]);

  const loadEarlier = async () => {
    const oldest = messages[0];
    if (!oldest || loadingOlder) return;
    setLoadingOlder(true);
    const el = scroller.current;
    const before = el ? el.scrollHeight : 0;
    const res = await listMessagesAction({ conversation_id: id, before: oldest.id, limit: 50 });
    setLoadingOlder(false);
    if (res.error) return void toast.error(say(res.error));
    stick.current = false;
    setOlder((prev) => mergeMessages(prev, res.data.items));
    setOlderMore(res.data.has_more);
    // Keep the message the reader was on in place.
    requestAnimationFrame(() => {
      if (el) el.scrollTop = el.scrollHeight - before;
    });
  };

  // ----- sending ------------------------------------------------------------------------------

  const patchPending = useCallback((clientId: string, patch: Partial<PendingMessage>) => {
    setPending((prev) => prev.map((p) => (p.client_id === clientId ? { ...p, ...patch } : p)));
  }, []);

  const deliver = useCallback(
    async (first: PendingMessage) => {
      let attempts = first.attempts;
      for (;;) {
        patchPending(first.client_id, { state: 'sending', error: null, attempts });
        try {
          let keys = keysOf.current.get(first.client_id);
          if (!keys) {
            keys = [];
            for (const f of filesOf.current.get(first.client_id) ?? []) keys.push(await uploadAttachment(id, f));
            keysOf.current.set(first.client_id, keys);
          }
          let res;
          try {
            res = await sendMessageAction({ conversation_id: id, body: first.body, attachment_keys: keys, client_id: first.client_id });
          } catch {
            throw { message: 'network_error' } satisfies Fail;
          }
          if (res.error) throw res.error;
          stick.current = true;
          upsert(res.data.message);
          setPending((prev) => prev.filter((x) => x.client_id !== first.client_id));
          filesOf.current.delete(first.client_id);
          keysOf.current.delete(first.client_id);
          void qc.invalidateQueries({ queryKey: ['inbox', 'list'] });
          return;
        } catch (e) {
          const code = codeOf(e);
          // A lost connection or the rate limit gets a few automatic tries (the same `client_id`, so never a duplicate); anything else waits for the person.
          if (isTransientSendError(code) && attempts < MAX_AUTO_RETRIES && alive.current) {
            attempts += 1;
            patchPending(first.client_id, { state: 'queued', attempts, error: code });
            await new Promise((r) => window.setTimeout(r, retryDelayMs(attempts)));
            if (!alive.current) return;
            continue;
          }
          patchPending(first.client_id, { state: 'failed', error: code });
          return;
        }
      }
    },
    [id, patchPending, qc, upsert],
  );

  const send = () => {
    const body = draft.trim();
    if (!body && files.length === 0) return;
    const p: PendingMessage = {
      client_id: newClientId(),
      conversation_id: id,
      body: body || null,
      local_images: files.map((f) => f.name),
      created_at: new Date().toISOString(),
      state: 'sending',
      attempts: 0,
      error: null,
    };
    filesOf.current.set(p.client_id, files);
    setPending((prev) => [...prev, p]);
    setDraft('');
    setFiles([]);
    stick.current = true;
    void deliver(p);
  };

  const retry = (p: PendingMessage) => void deliver({ ...p, attempts: 0 });
  const discard = (p: PendingMessage) => {
    filesOf.current.delete(p.client_id);
    keysOf.current.delete(p.client_id);
    setPending((prev) => prev.filter((x) => x.client_id !== p.client_id));
  };

  const addFiles = (picked: File[]) => {
    const room = MESSAGE_MAX_ATTACHMENTS - files.length;
    if (picked.length > room) toast.error(say({ message: 'too_many_attachments' }));
    const ok: File[] = [];
    for (const f of picked.slice(0, Math.max(room, 0))) {
      const bad = imageProblem(f);
      if (bad) toast.error(say({ message: bad }));
      else ok.push(f);
    }
    if (ok.length) setFiles((prev) => [...prev, ...ok]);
  };

  const fill = (text: string) => {
    setDraft((d) => (d.trim() ? `${d.trim()} ${text}` : text));
    input.current?.focus();
  };

  // ----- message actions ----------------------------------------------------------------------

  const saveEdit = async () => {
    if (!editing) return;
    setBusy(true);
    const res = await editMessageAction({ message_id: editing.id, body: editing.text });
    setBusy(false);
    if (res.error) return void toast.error(say(res.error));
    upsert(res.data.message);
    setEditing(null);
  };
  const remove = async (m: MessageView) => {
    const res = await deleteMessageAction({ message_id: m.id });
    if (res.error) return void toast.error(say(res.error));
    upsert(res.data.message);
  };
  const hide = async (m: MessageView) => {
    const res = await hideMessageAction({ message_id: m.id });
    if (res.error) return void toast.error(say(res.error));
    setHidden((prev) => new Set(prev).add(m.id));
  };
  const submitReport = async () => {
    if (dialog?.kind !== 'report') return;
    setBusy(true);
    const res = await reportMessageAction({ message_id: dialog.message.id, reason, note: note.trim() || null });
    setBusy(false);
    if (res.error) return void toast.error(say(res.error));
    toast.success(t('reportSent'));
    setDialog(null);
    setNote('');
  };

  const toggle = async (kind: 'archive' | 'mute') => {
    if (!head) return;
    const res =
      kind === 'archive'
        ? await setArchivedAction({ conversation_id: id, archived: !head.archived })
        : await setMutedAction({ conversation_id: id, muted: !head.muted });
    if (res.error) return void toast.error(say(res.error));
    refreshAll();
    if (kind === 'archive' && !head.archived) router.push('/inbox');
  };
  const block = async () => {
    if (!head) return;
    setBusy(true);
    const res = head.status === 'blocked' ? await unblockUserAction({ user_id: head.counterpart.id }) : await blockUserAction({ user_id: head.counterpart.id });
    setBusy(false);
    if (res.error) return void toast.error(say(res.error));
    setDialog(null);
    toast.success(head.status === 'blocked' ? t('unblocked') : t('blocked'));
    refreshAll();
    if (head.status !== 'blocked') router.push('/inbox');
  };

  // ----- render -------------------------------------------------------------------------------

  if (header.isError || (latest.isError && !latest.data)) {
    const e = (header.error ?? latest.error) as Fail | null;
    return (
      <div role="alert" className="flex h-full flex-col items-center justify-center gap-3 p-8 text-center">
        <Link href="/inbox" className={cn(buttonVariants({ variant: 'ghost', size: 'md' }), 'lg:hidden')}><ArrowLeft aria-hidden /> {t('back')}</Link>
        <p className="text-sm text-muted-foreground">{say(e)}</p>
        <Button type="button" variant="outline" onClick={() => { void header.refetch(); void latest.refetch(); }}>{t('retry')}</Button>
      </div>
    );
  }
  if (!head || !latest.data) {
    return (
      <div className="flex h-full flex-col" aria-busy="true">
        <div className="flex items-center gap-3 border-b border-border p-3"><Skeleton className="size-10 rounded-full" /><Skeleton className="h-10 flex-1" /></div>
        <div className="flex-1 space-y-3 p-4"><Skeleton className="h-10 w-2/3" /><Skeleton className="ms-auto h-10 w-1/2" /><Skeleton className="h-10 w-3/5" /></div>
      </div>
    );
  }

  const avatar = head.counterpart.avatar ? resolveMediaUrl(head.counterpart.avatar) : null;
  const cover = head.listing.photo ? resolveMediaUrl(head.listing.photo) : null;
  const isEmpty = messages.length === 0 && shownPending.length === 0;
  const statusKey = `listingStatus.${head.listing.status}`;

  return (
    <section aria-label={t('threadLabel', { name: head.counterpart.name })} className="flex h-full min-h-0 flex-col">
      <header className="border-b border-border">
        <div className="flex items-center gap-2 p-3">
          <Link href="/inbox" aria-label={t('back')} className={cn(buttonVariants({ variant: 'ghost', size: 'icon-md' }), 'lg:hidden')}>
            <ArrowLeft aria-hidden />
          </Link>
          <Avatar size="lg" className="size-10">
            {avatar ? <AvatarImage src={avatar} alt="" /> : null}
            <AvatarFallback>{initials(head.counterpart.name)}</AvatarFallback>
          </Avatar>
          <div className="min-w-0 flex-1">
            <h1 className="truncate text-sm font-semibold">{head.counterpart.name}</h1>
            <CounterpartBadges trust={head.counterpart.trust_badges} status={head.counterpart.status_badges} />
          </div>
          <DropdownMenu>
            <DropdownMenuTrigger aria-label={t('threadMenu')} className={buttonVariants({ variant: 'ghost', size: 'icon-md' })}>
              <Ellipsis aria-hidden />
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              <DropdownMenuItem onClick={() => void toggle('mute')}>{head.muted ? t('menu.unmute') : t('menu.mute')}</DropdownMenuItem>
              <DropdownMenuItem onClick={() => void toggle('archive')}>{head.archived ? t('menu.unarchive') : t('menu.archive')}</DropdownMenuItem>
              <DropdownMenuSeparator />
              <DropdownMenuItem variant="destructive" onClick={() => setDialog({ kind: 'block' })}>
                {head.status === 'blocked' ? t('menu.unblock') : t('menu.block')}
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
        <Link href={`/listings/${head.listing.id}`} className="flex items-center gap-3 border-t border-border/60 bg-muted/40 px-3 py-2 hover:bg-muted">
          {cover ? (
            // eslint-disable-next-line @next/next/no-img-element -- a small CDN thumbnail
            <img src={cover} alt="" className="size-10 shrink-0 rounded-lg object-cover" />
          ) : (
            <span className="size-10 shrink-0 rounded-lg bg-muted" aria-hidden />
          )}
          <span className="min-w-0 flex-1">
            <span className="block truncate text-sm font-medium">{head.listing.title}</span>
            <ListingRefText value={head.listing.reference_number} className="block" />
            <span className="block truncate text-xs text-muted-foreground">
              {formatEtb(head.listing.price, priceUnitForPurpose(head.listing.purpose))}
              {head.listing.status !== 'active' && tAll.has(`inbox.${statusKey}` as never) ? ` · ${t(statusKey as never)}` : ''}
            </span>
          </span>
          <span className="shrink-0 text-xs font-medium text-brand-text">{t('viewListing')}</span>
        </Link>
      </header>

      <div ref={scroller} onScroll={onScroll} className="min-h-0 flex-1 overflow-y-auto px-3 py-2" aria-live="polite" aria-relevant="additions">
        {hasEarlier ? (
          <div className="py-2 text-center">
            <Button type="button" variant="ghost" size="md" disabled={loadingOlder} onClick={() => void loadEarlier()}>
              {loadingOlder ? <Loader2 className="animate-spin" aria-hidden /> : null} {t('loadEarlier')}
            </Button>
          </div>
        ) : null}

        {isEmpty ? (
          <div className="mx-auto max-w-sm py-10 text-center">
            <p className="text-sm font-medium">{head.my_role === 'seeker' ? t('starters.title') : t('emptyThread')}</p>
            {head.my_role === 'seeker' && head.can_send ? (
              <ul className="mt-3 flex flex-col items-stretch gap-2">
                {STARTER_PROMPTS.map((p) => (
                  <li key={p.id}>
                    <button
                      type="button"
                      onClick={() => fill(phraseText(p, lang))}
                      className="w-full rounded-xl border border-border bg-background px-4 py-2.5 text-sm hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                    >
                      {phraseText(p, lang)}
                    </button>
                  </li>
                ))}
              </ul>
            ) : null}
          </div>
        ) : null}

        {rows.map((r) =>
          r.type === 'day' ? (
            <p key={`d-${r.key}`} className="my-3 text-center text-xs font-medium text-muted-foreground">
              <span className="rounded-full bg-muted px-3 py-1">{r.kind === 'date' ? dayText(r.key, locale) : t(r.kind)}</span>
            </p>
          ) : (
            <MessageItem
              key={r.message.id}
              m={r.message}
              delivery={r.message.mine && r.message.seq === lastMineSeq ? deliveryOf(r.message.seq, head.counterpart_read_seq) : null}
              actions={{
                onEdit: (m) => setEditing({ id: m.id, text: m.body ?? '' }),
                onDelete: (m) => void remove(m),
                onHide: (m) => void hide(m),
                onReport: (m) => setDialog({ kind: 'report', message: m }),
                onChanged: refreshAll,
              }}
            />
          ),
        )}
        {shownPending.map((p) => (
          <PendingItem key={p.client_id} p={p} onRetry={() => retry(p)} onDiscard={() => discard(p)} />
        ))}
      </div>

      {head.can_send ? (
        <>
          {head.my_role === 'lister' ? <QuickReplies onPick={fill} /> : null}
          <Composer value={draft} onChange={setDraft} files={files} onFiles={addFiles} onRemoveFile={(i) => setFiles((f) => f.filter((_, j) => j !== i))} onSend={send} inputRef={input} />
        </>
      ) : (
        <p role="status" className="border-t border-border bg-muted/40 px-4 py-3 text-center text-sm text-muted-foreground">
          {say({ message: head.status === 'blocked' ? 'conversation_blocked' : 'conversation_closed' })}
        </p>
      )}

      <Dialog open={editing !== null} onOpenChange={(o) => !o && setEditing(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t('editTitle')}</DialogTitle>
            <DialogDescription>{t('editHelp')}</DialogDescription>
          </DialogHeader>
          <Textarea value={editing?.text ?? ''} onChange={(e) => setEditing((s) => (s ? { ...s, text: e.target.value } : s))} rows={4} aria-label={t('editTitle')} />
          <DialogFooter>
            <Button type="button" variant="ghost" onClick={() => setEditing(null)}>{t('cancel')}</Button>
            <Button type="button" disabled={busy || !editing?.text.trim()} onClick={() => void saveEdit()}>{t('save')}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={dialog?.kind === 'block'} onOpenChange={(o) => !o && setDialog(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{head.status === 'blocked' ? t('unblockTitle', { name: head.counterpart.name }) : t('blockTitle', { name: head.counterpart.name })}</DialogTitle>
            <DialogDescription>{head.status === 'blocked' ? t('unblockHelp') : t('blockHelp')}</DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button type="button" variant="ghost" onClick={() => setDialog(null)}>{t('cancel')}</Button>
            <Button type="button" variant={head.status === 'blocked' ? 'default' : 'destructive'} disabled={busy} onClick={() => void block()}>
              {head.status === 'blocked' ? t('menu.unblock') : t('menu.block')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={dialog?.kind === 'report'} onOpenChange={(o) => !o && setDialog(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t('reportTitle')}</DialogTitle>
            <DialogDescription>{t('reportHelp')}</DialogDescription>
          </DialogHeader>
          <fieldset className="space-y-2">
            <legend className="sr-only">{t('reportReason')}</legend>
            {MESSAGE_REPORT_REASONS.map((r) => (
              <label key={r} className="flex cursor-pointer items-center gap-2 rounded-lg border border-border px-3 py-2 text-sm has-[:checked]:border-brand has-[:checked]:bg-brand-light">
                <input type="radio" name="report-reason" value={r} checked={reason === r} onChange={() => setReason(r)} className="accent-[var(--brand)]" />
                {t(`reasons.${r}`)}
              </label>
            ))}
          </fieldset>
          <Textarea value={note} onChange={(e) => setNote(e.target.value)} maxLength={500} rows={3} placeholder={t('reportNote')} aria-label={t('reportNote')} />
          <DialogFooter>
            <Button type="button" variant="ghost" onClick={() => setDialog(null)}>{t('cancel')}</Button>
            <Button type="button" disabled={busy} onClick={() => void submitReport()}>{t('reportSubmit')}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </section>
  );
}
