import type { Metadata } from 'next';
import { getTranslations, setRequestLocale } from 'next-intl/server';

export async function generateMetadata({
  params,
}: {
  params: Promise<{ locale: string }>;
}): Promise<Metadata> {
  const { locale } = await params;
  const t = await getTranslations({ locale, namespace: 'company' });
  return { title: `${t('termsTitle')} · Gezalink`, description: t('tagline') };
}

const SECTIONS = [
  { h: 'Using GezaLink', p: 'GezaLink is a managed marketplace connecting renters and buyers with verified property listings in Ethiopia. By using the platform you agree to use it lawfully and to provide accurate information.' },
  { h: 'Listings & verification', p: 'Listings are submitted by owners and licensed brokers and reviewed by our team before publishing. We take reasonable steps to verify ownership but do not guarantee the condition, availability, or legal status of any property.' },
  { h: 'Contacting agents', p: 'Enquiries are routed through GezaLink’s verified channels. You agree not to attempt to bypass the platform to circumvent its protections or fees.' },
  { h: 'Accounts', p: 'You are responsible for activity under your account and for keeping your phone number and contact details current. We may suspend accounts that violate these terms.' },
  { h: 'Liability', p: 'GezaLink provides the platform “as is”. To the extent permitted by law, we are not liable for disputes, losses, or damages arising from transactions between users.' },
  { h: 'Changes', p: 'We may update these terms; material changes will be posted here with an updated date.' },
];

export default async function TermsPage({
  params,
}: {
  params: Promise<{ locale: string }>;
}) {
  const { locale } = await params;
  setRequestLocale(locale);
  const t = await getTranslations('company');

  return (
    <div className="mx-auto max-w-3xl px-4 py-14 sm:px-6 lg:px-8">
      <h1 className="text-3xl font-bold tracking-tight">{t('termsTitle')}</h1>
      <p className="mt-2 text-sm text-muted-foreground">{t('lastUpdated')} 2026-07-23</p>
      <div className="mt-8 space-y-8">
        {SECTIONS.map((s, i) => (
          <section key={s.h}>
            <h2 className="text-lg font-semibold">
              {i + 1}. {s.h}
            </h2>
            <p className="mt-2 text-sm leading-relaxed text-muted-foreground">{s.p}</p>
          </section>
        ))}
      </div>
    </div>
  );
}
