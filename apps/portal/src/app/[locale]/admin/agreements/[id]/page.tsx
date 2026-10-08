import { AgreementScreen } from '../AgreementScreen';

export const metadata = { title: 'Agreement | Gezalink Portal' };

export default async function AgreementPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <AgreementScreen reference={{ agreementId: id }} />;
}
