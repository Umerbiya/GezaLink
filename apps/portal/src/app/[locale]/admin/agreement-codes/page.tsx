import { listCodeBatches, listCodeInventory, listCities } from '@Gezalink/api';
import { AgreementCodesPanel } from '@/components/agreement-codes/AgreementCodesPanel';

export const metadata = { title: 'Agreement Codes | Gezalink Portal' };

export default async function AgreementCodesPage() {
  const [{ data: batches, error: batchesError }, { data: codes, error: codesError }, { data: cities }] =
    await Promise.all([listCodeBatches(), listCodeInventory(), listCities()]);

  if (batchesError || codesError || !batches || !codes) {
    return (
      <div className="flex h-full items-center justify-center">
        <p className="text-muted-foreground">Failed to load Agreement Codes: {(batchesError ?? codesError) as any}</p>
      </div>
    );
  }

  return (
    <div className="max-w-6xl mx-auto space-y-6 animate-in fade-in slide-in-from-bottom-4 duration-500 py-2">
      <AgreementCodesPanel batches={batches} codes={codes} cities={cities ?? []} />
    </div>
  );
}
