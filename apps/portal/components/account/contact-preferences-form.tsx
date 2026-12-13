'use client';

import { useState, useTransition } from 'react';
import { useTranslations } from 'next-intl';
import { Check, CircleAlert } from 'lucide-react';
import { setContactPreferencesAction } from '@Gezalink/api/modules/engagement/actions';
import { CONTACT_CHANNELS, normalizeTelegramUsername, type ContactChannel } from '@Gezalink/core-sdk/contact';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { chatErrorKey } from '@/lib/chat-errors';

/**
 * Contact preferences: which of Call, WhatsApp and Telegram a seeker is offered after "Show contact" on the member's listings.
 * In-app chat is always on. The rules (a verified phone for Call and WhatsApp, a username for Telegram) are enforced by the SQL door
 * `_set_my_contact_preferences`; this form only says so early.
 */
export function ContactPreferencesForm({
  channels: initialChannels,
  telegramUsername,
  phoneVerified,
}: {
  channels: ContactChannel[];
  telegramUsername: string | null;
  phoneVerified: boolean;
}) {
  const t = useTranslations('account.contact');
  const tAll = useTranslations();
  const [channels, setChannels] = useState<ContactChannel[]>(initialChannels);
  const [username, setUsername] = useState(telegramUsername ?? '');
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();

  const has = (c: ContactChannel) => channels.includes(c);
  const toggle = (c: ContactChannel, on: boolean) => {
    setSaved(false);
    setChannels((cur) => CONTACT_CHANNELS.filter((k) => (k === c ? on : cur.includes(k))));
  };
  const needsPhone = (has('phone') || has('whatsapp')) && !phoneVerified;
  const tgOk = !has('telegram') || normalizeTelegramUsername(username) !== null;

  const save = () =>
    start(async () => {
      setError(null);
      setSaved(false);
      const res = await setContactPreferencesAction({ channels, telegram_username: username.trim() || null });
      if (res.error) {
        const key = chatErrorKey(res.error);
        return setError(tAll.has(key as never) ? tAll(key as never) : t('saveError'));
      }
      setSaved(true);
    });

  const rows: Array<{ id: ContactChannel; label: string; hint: string }> = [
    { id: 'phone', label: t('phone'), hint: t('phoneHint') },
    { id: 'whatsapp', label: t('whatsapp'), hint: t('whatsappHint') },
    { id: 'telegram', label: t('telegram'), hint: t('telegramHint') },
  ];

  return (
    <section aria-labelledby="contact-prefs-title" className="space-y-4 rounded-2xl border border-border p-5">
      <div>
        <h2 id="contact-prefs-title" className="text-base font-semibold">{t('title')}</h2>
        <p className="text-sm text-muted-foreground">{t('subtitle')}</p>
      </div>
      <ul className="space-y-3">
        {rows.map((r) => (
          <li key={r.id} className="flex items-start gap-3">
            <Checkbox id={`contact-${r.id}`} checked={has(r.id)} onCheckedChange={(v) => toggle(r.id, v === true)} className="mt-1" />
            <div className="min-w-0 flex-1">
              <Label htmlFor={`contact-${r.id}`} className="font-medium">{r.label}</Label>
              <p className="text-xs text-muted-foreground">{r.hint}</p>
              {r.id === 'telegram' && has('telegram') ? (
                <div className="mt-2 max-w-xs space-y-1">
                  <Input
                    value={username}
                    onChange={(e) => {
                      setUsername(e.target.value);
                      setSaved(false);
                    }}
                    placeholder="@username"
                    autoCapitalize="none"
                    autoCorrect="off"
                    spellCheck={false}
                    dir="ltr"
                    aria-label={t('telegramUsername')}
                    aria-invalid={!tgOk}
                  />
                  {!tgOk ? <p className="text-xs text-destructive">{tAll('inbox.errors.telegram_username_invalid')}</p> : null}
                </div>
              ) : null}
            </div>
          </li>
        ))}
      </ul>
      <p className="text-xs text-muted-foreground">{t('chatAlways')}</p>
      {needsPhone ? (
        <Alert>
          <CircleAlert aria-hidden />
          <AlertDescription>{t('verifyPhone')}</AlertDescription>
        </Alert>
      ) : null}
      {error ? (
        <Alert variant="destructive" role="alert">
          <CircleAlert aria-hidden />
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      ) : null}
      <div className="flex items-center gap-3">
        <Button type="button" onClick={save} disabled={pending || !tgOk}>
          {pending ? t('saving') : t('save')}
        </Button>
        {saved ? (
          <span role="status" className="flex items-center gap-1 text-sm text-muted-foreground">
            <Check className="size-4" aria-hidden /> {t('saved')}
          </span>
        ) : null}
      </div>
    </section>
  );
}
