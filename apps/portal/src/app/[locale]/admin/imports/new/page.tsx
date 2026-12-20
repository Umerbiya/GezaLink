import { listImportBatchesAction } from '@Gezalink/api/modules/imports/actions';

import { BillingPage } from '@/components/billing/BillingPage';
import { ImportsOff } from '@/components/imports/ImportViews';
import { NewImportForm } from '@/components/imports/NewImportForm';
import { isFeatureOff } from '@/lib/imports-console';

export const metadata = { title: 'Start an import | Gezalink Portal' };

export default async function NewImportPage() {
  // The flag decides before a form is drawn: asking for one row is the cheapest call that applies the same gate as every other action.
  const probe = await listImportBatchesAction({ limit: 1 });
  if (probe.error && isFeatureOff(probe.error)) return <ImportsOff />;

  return (
    <BillingPage title="Start an import" subtitle="Choose the agency, then read their sheet. Nothing is created until you confirm.">
      <NewImportForm />
    </BillingPage>
  );
}
