import type { Metadata } from 'next';
import { getTranslations, setRequestLocale } from 'next-intl/server';
import { JsonLd } from '@/components/marketplace/json-ld';

export async function generateMetadata({
  params,
}: {
  params: Promise<{ locale: string }>;
}): Promise<Metadata> {
  const { locale } = await params;
  const t = await getTranslations({ locale, namespace: 'company' });
  return { title: `${t('faqTitle')} · Gezalink`, description: t('tagline') };
}

const FAQ_KEYS = ['faq1', 'faq2', 'faq3', 'faq4', 'faq5'] as const;

export default async function FaqPage({
  params,
}: {
  params: Promise<{ locale: string }>;
}) {
  const { locale } = await params;
  setRequestLocale(locale);
  const t = await getTranslations('company');

  return (
    <div className="mx-auto max-w-3xl px-4 py-14 sm:px-6 lg:px-8">
      <JsonLd
        data={{
          '@context': 'https://schema.org',
          '@type': 'FAQPage',
          mainEntity: FAQ_KEYS.map((k) => ({
            '@type': 'Question',
            name: t(`${k}q`),
            acceptedAnswer: { '@type': 'Answer', text: t(`${k}a`) },
          })),
        }}
      />
      <h1 className="text-3xl font-bold tracking-tight">{t('faqTitle')}</h1>
      <dl className="mt-8 divide-y divide-border">
        {FAQ_KEYS.map((k) => (
          <div key={k} className="py-5">
            <dt className="font-semibold">{t(`${k}q`)}</dt>
            <dd className="mt-2 text-sm leading-relaxed text-muted-foreground">{t(`${k}a`)}</dd>
          </div>
        ))}
      </dl>
    </div>
  );
}
