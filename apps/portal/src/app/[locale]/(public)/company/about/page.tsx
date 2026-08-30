import type { Metadata } from 'next';
import { getTranslations, setRequestLocale } from 'next-intl/server';
import { ShieldCheck, Handshake, MapPin } from 'lucide-react';
import { JsonLd } from '@/components/marketplace/json-ld';

export async function generateMetadata({
  params,
}: {
  params: Promise<{ locale: string }>;
}): Promise<Metadata> {
  const { locale } = await params;
  const t = await getTranslations({ locale, namespace: 'company' });
  return { title: `${t('aboutTitle')} · Gezalink`, description: t('tagline') };
}

export default async function AboutPage({
  params,
}: {
  params: Promise<{ locale: string }>;
}) {
  const { locale } = await params;
  setRequestLocale(locale);
  const t = await getTranslations('company');

  const pillars = [
    { icon: ShieldCheck, key: 'Verified' },
    { icon: Handshake, key: 'Agent' },
    { icon: MapPin, key: 'Addis' },
  ];

  return (
    <div className="mx-auto max-w-3xl px-4 py-14 sm:px-6 lg:px-8">
      <JsonLd
        data={{
          '@context': 'https://schema.org',
          '@type': 'Organization',
          name: 'GezaLink',
          description: t('tagline'),
          areaServed: 'Addis Ababa, Ethiopia',
        }}
      />
      <h1 className="text-3xl font-bold tracking-tight">{t('aboutTitle')}</h1>
      <p className="mt-4 text-lg text-muted-foreground">{t('tagline')}</p>

      <div className="mt-6 space-y-4 text-sm leading-relaxed text-muted-foreground">
        <p>{t('aboutP1')}</p>
        <p>{t('aboutP2')}</p>
      </div>

      <div className="mt-10 grid gap-4 sm:grid-cols-3">
        {pillars.map((p) => (
          <div key={p.key} className="rounded-xl border border-border p-5">
            <p.icon className="size-6 text-primary" />
            <h2 className="mt-3 text-sm font-semibold">{t(`pillar${p.key}Title`)}</h2>
            <p className="mt-1 text-xs text-muted-foreground">{t(`pillar${p.key}Body`)}</p>
          </div>
        ))}
      </div>
    </div>
  );
}
