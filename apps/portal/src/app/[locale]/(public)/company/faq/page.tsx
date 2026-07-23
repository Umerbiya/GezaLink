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

const FAQS = [
  {
    q: 'Do I need an account to browse listings?',
    a: 'No. You can search, filter, view listings, save favorites and save searches as a guest. An account is only needed when you want to contact an agent or sync your saved items across devices.',
  },
  {
    q: 'What does “Karta-verified” mean?',
    a: 'Before a listing goes live, our team checks it against ownership (Karta) documentation. It’s our safeguard against fake or duplicate listings.',
  },
  {
    q: 'How do I contact the agent for a property?',
    a: 'Open a listing and tap “Contact agent”. You’ll sign in with your phone number, and we connect you through GezaLink’s verified WhatsApp/Telegram channel — your details are never shown publicly.',
  },
  {
    q: 'Will my saved favorites carry over when I sign in?',
    a: 'Yes. Anything you save as a guest — favorites, saved searches, recently viewed — is merged into your profile the first time you sign in.',
  },
  {
    q: 'How do I list my property?',
    a: 'Tap “List for free”, verify your identity, and submit your property with photos. Our team reviews and publishes it, and routes enquiries to you.',
  },
];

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
          mainEntity: FAQS.map((f) => ({
            '@type': 'Question',
            name: f.q,
            acceptedAnswer: { '@type': 'Answer', text: f.a },
          })),
        }}
      />
      <h1 className="text-3xl font-bold tracking-tight">{t('faqTitle')}</h1>
      <dl className="mt-8 divide-y divide-border">
        {FAQS.map((f) => (
          <div key={f.q} className="py-5">
            <dt className="font-semibold">{f.q}</dt>
            <dd className="mt-2 text-sm leading-relaxed text-muted-foreground">{f.a}</dd>
          </div>
        ))}
      </dl>
    </div>
  );
}
