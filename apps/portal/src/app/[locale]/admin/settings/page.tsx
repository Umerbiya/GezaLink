import Link from 'next/link';
import { getSettingsAction, getSettingsHistoryAction } from '@Gezalink/api/modules/admin/actions';

import { BillingPage, BillingUnavailable } from '@/components/billing/BillingPage';
import { SettingsEditor } from '@/components/settings/SettingsEditor';
import { SettingsHistory } from '@/components/settings/SettingsHistory';

export const metadata = { title: 'Settings | Gezalink Portal' };

/**
 * `/admin/settings` (Admin only, S6.1): the operating settings of `system_configuration`, grouped, with the version history under them.
 * Every staff role keeps their own account page at `/admin/settings/account` (the header menu), which the route rules admit on its own.
 */
export default async function SettingsPage() {
  const [current, history] = await Promise.all([getSettingsAction(), getSettingsHistoryAction({ limit: 15 })]);
  if (current.error) return <BillingUnavailable what="The settings" code={current.error.code} />;

  return (
    <BillingPage title="Settings" subtitle="Platform-wide limits and switches. Each save is a new version, kept below with who made it and why.">
      <p className="text-sm text-muted-foreground">
        Your own name, phone and password are on <Link className="underline" href="/admin/settings/account">your account page</Link>.
      </p>
      <SettingsEditor values={current.data.values} />
      <section className="space-y-3" aria-label="Version history">
        <h2 className="text-base font-semibold text-foreground">Version history</h2>
        {history.error ? <p className="text-sm text-muted-foreground">The history could not be loaded.</p> : <SettingsHistory versions={history.data} />}
      </section>
    </BillingPage>
  );
}
