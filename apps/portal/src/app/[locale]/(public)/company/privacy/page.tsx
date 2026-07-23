import type { Metadata } from 'next';
import { getTranslations, setRequestLocale } from 'next-intl/server';
import { Link } from '@/i18n/navigation';

export async function generateMetadata({
  params,
}: {
  params: Promise<{ locale: string }>;
}): Promise<Metadata> {
  const { locale } = await params;
  const t = await getTranslations({ locale, namespace: 'company' });
  return { title: `${t('privacyTitle')} · Gezalink`, description: t('tagline') };
}

export default async function PrivacyPage({
  params,
}: {
  params: Promise<{ locale: string }>;
}) {
  const { locale } = await params;
  setRequestLocale(locale);
  const t = await getTranslations('company');

  return (
    <div className="mx-auto max-w-3xl px-4 py-14 sm:px-6 lg:px-8">
      <h1 className="text-3xl font-bold tracking-tight">{t('privacyTitle')}</h1>
      <p className="mt-2 text-sm text-muted-foreground">{t('lastUpdated')} 2026-07-23</p>

      <div className="mt-8 space-y-8 text-sm leading-relaxed text-muted-foreground">
        <section>
          <h2 className="text-lg font-semibold text-foreground">What we collect</h2>
          <p className="mt-2">
            When you contact an agent or create an account we collect your phone number and name. Property
            enquiries you send are stored so we can route and support them. We process personal data in
            line with Ethiopia’s Personal Data Protection Proclamation.
          </p>
        </section>

        <section>
          <h2 className="text-lg font-semibold text-foreground">Browsing as a guest</h2>
          <p className="mt-2">
            You can browse without an account. Your favorites, saved searches and recently-viewed listings
            are stored only on <em>your device</em> (in your browser), never on our servers, until you
            choose to sign in — at which point they are merged into your profile. Guest data is
            automatically cleared after 90 days of inactivity, and you can remove it at any time from your{' '}
            <Link href="/favorites" className="text-primary hover:underline">Saved Homes</Link> page
            (“Clear my saved info”).
          </p>
        </section>

        <section>
          <h2 className="text-lg font-semibold text-foreground">How we use your data</h2>
          <p className="mt-2">
            To operate the marketplace: verifying listings, routing enquiries to the right agent, preventing
            fraud and abuse, and improving the service. We do not sell your personal data.
          </p>
        </section>

        <section>
          <h2 className="text-lg font-semibold text-foreground">Your rights</h2>
          <p className="mt-2">
            You may request access to, correction of, or deletion of your account data. Account deletion is
            available in your account settings, or contact{' '}
            <a href="mailto:support@gezalink.com" className="text-primary hover:underline">support@gezalink.com</a>.
          </p>
        </section>
      </div>
    </div>
  );
}
