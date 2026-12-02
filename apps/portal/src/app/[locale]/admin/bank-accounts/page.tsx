import { getMyProfile } from '@Gezalink/api';
import { listBankAccountsAction } from '@Gezalink/api/modules/billing/actions';

import { BankAccountsView } from '@/components/billing/BankAccountsView';
import { BillingPage, BillingUnavailable } from '@/components/billing/BillingPage';

export const metadata = { title: 'Bank accounts | Gezalink Portal' };

export default async function BankAccountsPage() {
  const [accounts, me] = await Promise.all([listBankAccountsAction(), getMyProfile()]);
  if (accounts.error) return <BillingUnavailable what="The bank accounts" code={accounts.error.code} />;
  // `bank_account.manage` is Admin only: the action refuses anyone else, this only decides whether the controls are shown (Finance reads).
  const canEdit = me.data?.role === 'admin';
  return (
    <BillingPage title="Bank accounts" subtitle="Where buyers send a transfer. Shown at checkout with the payment reference.">
      <BankAccountsView accounts={accounts.data} canEdit={canEdit} />
    </BillingPage>
  );
}
