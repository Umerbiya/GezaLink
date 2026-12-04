'use client';

import { useMemo, useState, useSyncExternalStore } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import { Pencil } from 'lucide-react';
import { QUICK_REPLY_MAX_COUNT, QUICK_REPLY_MAX_LENGTH, resolveQuickReplies, type InboxLocale } from '@Gezalink/core-sdk/messaging';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Textarea } from '@/components/ui/textarea';
import { parseQuickReplies, QUICK_REPLIES_EVENT, quickRepliesFromText, readQuickRepliesRaw, saveQuickReplies } from '@/lib/inbox';

const subscribe = (notify: () => void) => {
  window.addEventListener('storage', notify);
  window.addEventListener(QUICK_REPLIES_EVENT, notify);
  return () => {
    window.removeEventListener('storage', notify);
    window.removeEventListener(QUICK_REPLIES_EVENT, notify);
  };
};

/**
 * Quick replies for a lister (S5.6, spec `engagement.md` §1): the three defaults in the reader's language, or the list the lister wrote
 * (one per language, kept on this device). A tap puts the line in the message box so it can be changed before it is sent.
 */
export function QuickReplies({ onPick, disabled }: { onPick: (text: string) => void; disabled?: boolean }) {
  const t = useTranslations('inbox.quick');
  const locale = useLocale() as InboxLocale;
  // The lister's own list lives in localStorage; the server snapshot is empty, so the defaults render first and the list swaps in on the client.
  const raw = useSyncExternalStore(subscribe, readQuickRepliesRaw, () => '');
  const custom = useMemo(() => parseQuickReplies(raw, locale), [raw, locale]);
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState('');

  const replies = resolveQuickReplies(custom, locale);

  const open = () => {
    setDraft(replies.join('\n'));
    setEditing(true);
  };
  const save = () => {
    saveQuickReplies(locale, quickRepliesFromText(draft));
    setEditing(false);
  };

  return (
    <>
      <div className="flex items-center gap-1.5 overflow-x-auto px-3 pb-2 [scrollbar-width:none]" role="group" aria-label={t('label')}>
        {replies.map((r) => (
          <button
            key={r}
            type="button"
            disabled={disabled}
            onClick={() => onPick(r)}
            className="shrink-0 rounded-full border border-border bg-background px-3 py-1.5 text-sm transition-colors hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50"
          >
            {r}
          </button>
        ))}
        <button
          type="button"
          onClick={open}
          aria-label={t('edit')}
          title={t('edit')}
          className="grid size-8 shrink-0 place-items-center rounded-full text-muted-foreground hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          <Pencil className="size-4" aria-hidden />
        </button>
      </div>

      <Dialog open={editing} onOpenChange={setEditing}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t('editTitle')}</DialogTitle>
            <DialogDescription>{t('editHelp', { max: QUICK_REPLY_MAX_COUNT, length: QUICK_REPLY_MAX_LENGTH })}</DialogDescription>
          </DialogHeader>
          <Textarea value={draft} onChange={(e) => setDraft(e.target.value)} rows={7} aria-label={t('editTitle')} />
          <DialogFooter>
            <Button type="button" variant="ghost" onClick={() => setDraft('')}>{t('reset')}</Button>
            <Button type="button" onClick={save}>{t('save')}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
