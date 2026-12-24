import { useEffect, useState } from 'react';
import { View } from 'react-native';

import { Button } from '@/components/ui/button';
import { InputField } from '@/components/ui/input-field';
import { Caption, Heading } from '@/components/ui/typography';
import { planErrorMessage } from '@/lib/plan-errors';
import { useTranslation } from '@/providers/locale-provider';
import { fetchBillingDetails, saveBillingDetails } from '@/services/api/plan-repo';

/**
 * "Billed to" (dec-23 5.3, the web's form on `/dashboard/invoices`): the name, TIN and address of the next invoices. The server checks
 * and trims; the form shows what it stored. It waits for the stored values before drawing, so a save cannot blank them by accident.
 */
export function BilledToForm() {
  const { t } = useTranslation();
  const [form, setForm] = useState<{ legal_name: string; tin: string; address: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState<string | undefined>();

  const shown = (d: { legal_name: string | null; tin: string | null; address: string | null }) => ({
    legal_name: d.legal_name ?? '',
    tin: d.tin ?? '',
    address: d.address ?? '',
  });

  useEffect(() => {
    let active = true;
    fetchBillingDetails()
      .then((d) => {
        if (active) setForm(shown(d));
      })
      .catch((err) => {
        if (active) setError(planErrorMessage(err, t));
      });
    return () => {
      active = false;
    };
  }, [t]);

  if (!form) return error ? <Caption className="text-danger">{error}</Caption> : null;

  const set = (key: keyof typeof form) => (value: string) => {
    setForm({ ...form, [key]: value });
    setSaved(false);
  };

  const save = async () => {
    setBusy(true);
    setError(undefined);
    setSaved(false);
    try {
      setForm(shown(await saveBillingDetails(form)));
      setSaved(true);
    } catch (err) {
      setError(planErrorMessage(err, t));
    } finally {
      setBusy(false);
    }
  };

  return (
    <View className="gap-3 rounded-card border border-card-border bg-card-bg p-4">
      <Heading level="h3">{t('billedTo.title')}</Heading>
      <Caption>{t('billedTo.intro')}</Caption>
      <InputField label={t('billedTo.name')} value={form.legal_name} onChangeText={set('legal_name')} maxLength={160} />
      <Caption>{t('billedTo.nameHelp')}</Caption>
      <InputField label={t('billedTo.tin')} value={form.tin} onChangeText={set('tin')} autoCapitalize="characters" autoCorrect={false} maxLength={20} />
      <InputField label={t('billedTo.address')} value={form.address} onChangeText={set('address')} maxLength={300} />
      <View accessibilityLiveRegion="polite">
        {error ? <Caption className="text-danger">{error}</Caption> : null}
        {saved ? <Caption>{t('billedTo.saved')}</Caption> : null}
      </View>
      <Button label={t('billedTo.save')} loading={busy} disabled={busy} onPress={() => void save()} />
    </View>
  );
}
