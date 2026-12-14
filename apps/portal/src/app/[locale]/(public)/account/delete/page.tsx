import type { Metadata } from 'next';
import { getTranslations, setRequestLocale } from 'next-intl/server';
import { AccountDeleteInfo } from '@/components/marketplace/account-delete-info';
import { localeAlternates, pageTitle } from '@/lib/seo';

/**
 * `/{locale}/account/delete`: public (R3.2, AUD-005). The app stores want a web address that explains account deletion; this is it. It holds
 * no account data, so a guest opens it (the proxy lets this one `/account/*` path through), and it links to sign-in for the deletion itself.
 */
export async function generateMetadata({ params }: { params: Promise<{ locale: string }> }): Promise<Metadata> {
  const { locale } = await params;
  const t = await getTranslations({ locale, namespace: 'accountDeletePage' });
  return { title: pageTitle(t('metaTitle')), description: t('metaDescription'), alternates: localeAlternates(locale, '/account/delete') };
}

export default async function AccountDeletePage({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  setRequestLocale(locale);
  return <AccountDeleteInfo />;
}
