import type { Metadata } from 'next';
import { getTranslations, setRequestLocale } from 'next-intl/server';
import { Mail, Phone, Clock, MessageCircle, Send, ArrowUpRight, type LucideIcon } from 'lucide-react';
import { getContactChannels } from '@Gezalink/api/public/contact-channels';
import { ContactForm } from '@/components/marketplace/contact-form';
import { JsonLd } from '@/components/marketplace/json-ld';
import { PageContainer, PageHeader } from '@/components/marketplace/page-shell';
import { SITE_URL, localeAlternates, pageTitle } from '@/lib/seo';
import { tgLink, telLink, waLink } from '@/lib/contact-links';
import { SUPPORT_EMAIL } from '@/lib/site-config';

export async function generateMetadata({
  params,
}: {
  params: Promise<{ locale: string }>;
}): Promise<Metadata> {
  const { locale } = await params;
  const t = await getTranslations({ locale, namespace: 'company' });
  return {
    title: pageTitle(t('contactTitle')),
    description: t('contactIntro'),
    alternates: localeAlternates(locale, '/company/contact'),
  };
}

// Channels come from `system_configuration` (staff-editable), so a number
// change never needs a deploy; refresh at most every 10 minutes.
export const revalidate = 600;

type Row = { key: string; icon: LucideIcon; label: string; value: string; href?: string; external?: boolean };

export default async function ContactPage({
  params,
}: {
  params: Promise<{ locale: string }>;
}) {
  const { locale } = await params;
  setRequestLocale(locale);
  const t = await getTranslations('company');
  const tContact = await getTranslations('listingContact');
  // Real, configured numbers only (audit A5): a channel that isn't set is not shown.
  const channels = await getContactChannels();

  const rows: Row[] = [
    channels.callCenterPhone && {
      key: 'phone',
      icon: Phone,
      label: t('contactPhone'),
      value: channels.callCenterPhone,
      href: telLink(channels.callCenterPhone),
    },
    channels.companyWhatsapp && {
      key: 'whatsapp',
      icon: MessageCircle,
      label: tContact('whatsapp'),
      value: channels.companyWhatsapp,
      href: waLink(channels.companyWhatsapp),
      external: true,
    },
    channels.companyTelegram && {
      key: 'telegram',
      icon: Send,
      label: tContact('telegram'),
      value: channels.companyTelegram,
      href: tgLink(channels.companyTelegram),
      external: true,
    },
    { key: 'email', icon: Mail, label: t('contactEmail'), value: SUPPORT_EMAIL, href: `mailto:${SUPPORT_EMAIL}` },
    { key: 'hours', icon: Clock, label: t('contactHours'), value: t('contactHoursValue') },
  ].filter(Boolean) as Row[];

  return (
    <PageContainer size="narrow" className="py-12 sm:py-16">
      <JsonLd
        data={{
          '@context': 'https://schema.org',
          '@type': 'Organization',
          name: 'GezaLink',
          url: SITE_URL,
          contactPoint: {
            '@type': 'ContactPoint',
            contactType: 'customer support',
            email: SUPPORT_EMAIL,
            ...(channels.callCenterPhone ? { telephone: channels.callCenterPhone } : {}),
            areaServed: 'ET',
            availableLanguage: ['en', 'am'],
          },
        }}
      />
      <PageHeader title={t('contactTitle')} description={t('contactIntro')} />

      <ul className="mt-10 grid gap-3 sm:grid-cols-2">
        {rows.map((r) => {
          const body = (
            <>
              <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-brand-light text-brand-text" aria-hidden>
                <r.icon className="size-5" />
              </span>
              <span className="min-w-0 flex-1">
                <span className="block text-xs font-medium uppercase tracking-wider text-muted-foreground">{r.label}</span>
                <span className="mt-0.5 block truncate font-semibold text-foreground">{r.value}</span>
              </span>
              {r.href && (
                <ArrowUpRight
                  className="size-4 shrink-0 text-muted-foreground transition-colors group-hover:text-brand-text"
                  aria-hidden
                />
              )}
            </>
          );
          const cls =
            'group flex h-full items-center gap-3.5 rounded-2xl border border-border bg-card p-4 shadow-sm transition-[border-color,box-shadow] duration-200';
          return (
            <li key={r.key}>
              {r.href ? (
                <a
                  href={r.href}
                  {...(r.external ? { target: '_blank', rel: 'noopener noreferrer' } : {})}
                  className={`${cls} hover:border-brand/30 hover:shadow-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring`}
                >
                  {body}
                </a>
              ) : (
                <div className={cls}>{body}</div>
              )}
            </li>
          );
        })}
      </ul>

      <ContactForm email={SUPPORT_EMAIL} whatsapp={channels.companyWhatsapp} />

      <div className="mt-8 flex items-start gap-3 rounded-2xl border border-brand/20 bg-brand-light/60 p-5 text-sm leading-relaxed text-foreground/85">
        <MessageCircle className="mt-0.5 size-5 shrink-0 text-brand-text" aria-hidden />
        <p>
          {t('contactListingNote')} <strong className="font-semibold text-foreground">{t('contactListingNoteAction')}</strong>{' '}
          {t('contactNoteTail')}
        </p>
      </div>
    </PageContainer>
  );
}
