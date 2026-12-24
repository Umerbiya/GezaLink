import type { Metadata } from 'next';
import { notFound, redirect } from 'next/navigation';
import { getTranslations } from 'next-intl/server';
import { getBillingDetailsAction, listMyInvoicesAction } from '@Gezalink/api/modules/billing/actions';
import { InvoicesView } from '@/components/invoices/invoices-view';
import { getAccountFlags } from '@/lib/billing-records';
import { PRIVATE_ROBOTS, pageTitle } from '@/lib/seo';

export const dynamic = 'force-dynamic';

export async function generateMetadata({ params }: { params: Promise<{ locale: string }> }): Promise<Metadata> {
  const { locale } = await params;
  const t = await getTranslations({ locale, namespace: 'invoices' });
  return { title: pageTitle(t('metaTitle')), robots: PRIVATE_ROBOTS };
}

/** The signed-in buyer's invoices (S4.7): PDFs in English and Amharic, and the "billed to" details for the next ones. */
export default async function InvoicesPage({ params }: { params: Promise<{ locale: string }> }) {
  // dec-8 M6: dark with the billing kill switch off, except for a member who already has an order (dec-23 4.1).
  if (!(await getAccountFlags()).billing_records) notFound();
  const { locale } = await params;
  const [invoices, details] = await Promise.all([listMyInvoicesAction(), getBillingDetailsAction()]);
  if (invoices.error?.code === 'UNAUTHENTICATED') redirect(`/${locale}?signin=1&redirect=/dashboard/invoices`);
  if (invoices.error) throw new Error(`my invoices: ${invoices.error.message}`);
  return <InvoicesView invoices={invoices.data} details={details.data ?? { legal_name: null, tin: null, address: null }} />;
}
