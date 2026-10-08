import { notFound } from 'next/navigation';

import { AgreementScreen } from '../AgreementScreen';

export const metadata = { title: 'New Agreement | Gezalink Portal' };

export default async function NewAgreementPage({ searchParams }: { searchParams: Promise<{ offerId?: string }> }) {
  const { offerId } = await searchParams;
  if (!offerId) notFound();
  return <AgreementScreen reference={{ offerId }} />;
}
