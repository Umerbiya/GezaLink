'use client';

import { useEffect, useId, useRef, useState } from 'react';
import { useTranslations } from 'next-intl';
import { Mail, MessageCircle } from 'lucide-react';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Field, FieldDescription, FieldError, FieldGroup, FieldLabel } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { waLink } from '@/lib/contact-links';
import { PHONE_PLACEHOLDER } from '@/lib/site-config';

/**
 * The contact page's message form.
 *
 * There is no "message GezaLink" action in the data layer, so the form hands the message to the
 * visitor's own mail app or WhatsApp, pre-filled, instead of storing it. If a support-ticket
 * action is added later, only `send` changes.
 */
export function ContactForm({ email, whatsapp }: { email: string; whatsapp: string | null }) {
  const t = useTranslations('company');
  const ids = useId();
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [message, setMessage] = useState('');
  const referenceInput = useRef<HTMLInputElement>(null);
  // `?ref=GZ-…` fills the field. Written after mount, so the page stays static.
  useEffect(() => {
    const ref = new URLSearchParams(window.location.search).get('ref');
    if (ref && referenceInput.current) referenceInput.current.value = ref.slice(0, 40);
  }, []);
  const [error, setError] = useState(false);
  const [sent, setSent] = useState<'email' | 'whatsapp' | null>(null);

  const compose = () => {
    const reference = referenceInput.current?.value.trim();
    const details = [
      reference && `${t('contactFormReference')}: ${reference}`,
      name.trim() && `${t('contactFormName')}: ${name.trim()}`,
      phone.trim() && `${t('contactFormPhone')}: ${phone.trim()}`,
    ].filter(Boolean);
    return [message.trim(), ...(details.length ? ['', ...details] : [])].join('\n');
  };

  const send = (via: 'email' | 'whatsapp') => {
    if (!message.trim()) {
      setError(true);
      setSent(null);
      return;
    }
    setError(false);
    setSent(via);
    const body = compose();
    window.location.href =
      via === 'whatsapp' && whatsapp
        ? waLink(whatsapp, body)
        : `mailto:${email}?subject=${encodeURIComponent(t('contactFormSubject'))}&body=${encodeURIComponent(body)}`;
  };

  return (
    <form
      noValidate
      onSubmit={(e) => {
        e.preventDefault();
        send('email');
      }}
      className="mt-8 rounded-2xl border border-border bg-card p-5 shadow-sm sm:p-6"
      aria-labelledby={`${ids}-title`}
    >
      <h2 id={`${ids}-title`} className="text-lg font-semibold">
        {t('contactFormTitle')}
      </h2>
      <p className="mt-1 text-sm text-muted-foreground">{t('contactFormIntro')}</p>

      <FieldGroup className="mt-5 gap-4">
        <div className="grid gap-4 sm:grid-cols-2">
          <Field>
            <FieldLabel htmlFor={`${ids}-name`}>{t('contactFormName')}</FieldLabel>
            <Input id={`${ids}-name`} controlSize="md" autoComplete="name" value={name} onChange={(e) => setName(e.target.value)} />
          </Field>
          <Field>
            <FieldLabel htmlFor={`${ids}-phone`}>{t('contactFormPhone')}</FieldLabel>
            <Input
              id={`${ids}-phone`}
              controlSize="md"
              inputMode="tel"
              autoComplete="tel"
              placeholder={PHONE_PLACEHOLDER}
              value={phone}
              onChange={(e) => setPhone(e.target.value)}
            />
          </Field>
        </div>

        <Field>
          <FieldLabel htmlFor={`${ids}-reference`}>{t('contactFormReference')}</FieldLabel>
          <Input
            id={`${ids}-reference`}
            controlSize="md"
            autoCapitalize="characters"
            placeholder="GZ-2026-000125"
            ref={referenceInput}
          />
        </Field>

        <Field data-invalid={error || undefined}>
          <FieldLabel htmlFor={`${ids}-message`}>
            {t('contactFormMessage')}
            <span className="text-destructive" aria-hidden> *</span>
          </FieldLabel>
          <Textarea
            id={`${ids}-message`}
            rows={5}
            required
            aria-invalid={error || undefined}
            aria-describedby={error ? `${ids}-message-error` : undefined}
            value={message}
            onChange={(e) => {
              setMessage(e.target.value);
              if (error) setError(false);
            }}
          />
          {error ? <FieldError id={`${ids}-message-error`}>{t('contactFormMessageRequired')}</FieldError> : null}
          <FieldDescription>{t('contactFormHandoff')}</FieldDescription>
        </Field>
      </FieldGroup>

      <div className="mt-5 flex flex-col gap-3 sm:flex-row">
        <Button type="submit" size="touch" shape="pill" className="sm:min-w-44">
          <Mail aria-hidden /> {t('contactFormSendEmail')}
        </Button>
        {whatsapp ? (
          <Button type="button" variant="whatsapp" size="touch" shape="pill" onClick={() => send('whatsapp')}>
            <MessageCircle aria-hidden /> {t('contactFormSendWhatsapp')}
          </Button>
        ) : null}
      </div>

      <div role="status" aria-live="polite">
        {sent ? (
          <Alert className="mt-4">
            <AlertDescription>{t('contactFormOpened', { email })}</AlertDescription>
          </Alert>
        ) : null}
      </div>
    </form>
  );
}
