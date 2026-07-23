import type { Metadata } from 'next';
import { getTranslations, setRequestLocale } from 'next-intl/server';
import { Mail, Phone, Clock, MessageCircle } from 'lucide-react';
import { JsonLd } from '@/components/marketplace/json-ld';

export async function generateMetadata({
  params,
}: {
  params: Promise<{ locale: string }>;
}): Promise<Metadata> {
  const { locale } = await params;
  const t = await getTranslations({ locale, namespace: 'company' });
  return { title: `${t('contactTitle')} · Gezalink`, description: t('tagline') };
}

export default async function ContactPage({
  params,
}: {
  params: Promise<{ locale: string }>;
}) {
  const { locale } = await params;
  setRequestLocale(locale);
  const t = await getTranslations('company');

  const rows = [
    { icon: Mail, label: 'Email', value: 'support@gezalink.com', href: 'mailto:support@gezalink.com' },
    { icon: Phone, label: 'Phone', value: '+251 11 000 0000', href: 'tel:+251110000000' },
    { icon: Clock, label: 'Hours', value: 'Mon–Sat, 8:30–17:30 EAT' },
  ];

  return (
    <div className="mx-auto max-w-2xl px-4 py-14 sm:px-6 lg:px-8">
      <JsonLd
        data={{
          '@context': 'https://schema.org',
          '@type': 'Organization',
          name: 'GezaLink',
          contactPoint: {
            '@type': 'ContactPoint',
            contactType: 'customer support',
            email: 'support@gezalink.com',
            telephone: '+251110000000',
            areaServed: 'ET',
            availableLanguage: ['en', 'am'],
          },
        }}
      />
      <h1 className="text-3xl font-bold tracking-tight">{t('contactTitle')}</h1>
      <p className="mt-3 text-muted-foreground">
        Questions about the platform, a listing, or your account? We’re here to help.
      </p>

      <ul className="mt-8 divide-y divide-border rounded-xl border border-border">
        {rows.map((r) => (
          <li key={r.label} className="flex items-center gap-3 p-4">
            <r.icon className="size-5 text-muted-foreground" />
            <span className="w-16 text-sm text-muted-foreground">{r.label}</span>
            {r.href ? (
              <a href={r.href} className="text-sm font-medium hover:text-primary">{r.value}</a>
            ) : (
              <span className="text-sm font-medium">{r.value}</span>
            )}
          </li>
        ))}
      </ul>

      <div className="mt-6 flex items-start gap-2 rounded-lg bg-muted/50 p-4 text-sm text-muted-foreground">
        <MessageCircle className="mt-0.5 size-4 shrink-0 text-primary" />
        <p>
          Enquiring about a specific property? Open the listing and tap <strong>Contact agent</strong> —
          we’ll connect you through GezaLink’s verified channel.
        </p>
      </div>
    </div>
  );
}
