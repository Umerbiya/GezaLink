import { useFocusEffect, useRouter } from 'expo-router';
import { FileText } from 'lucide-react-native';
import { useCallback, useState } from 'react';
import { ActivityIndicator, Linking, RefreshControl, View } from 'react-native';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';

import { Button } from '@/components/ui/button';
import { BilledToForm } from '@/components/billed-to-form';
import { EmptyState } from '@/components/ui/empty-state';
import { FormScrollView } from '@/components/ui/keyboard-aware-scroll-view';
import { ScreenHeader } from '@/components/ui/screen-header';
import { Body, Caption } from '@/components/ui/typography';
import { formatDateLong } from '@/lib/date';
import { birr } from '@/lib/posting-fee';
import { planErrorMessage } from '@/lib/plan-errors';
import { useTranslation } from '@/providers/locale-provider';
import { useFlag } from '@/providers/remote-config-provider';
import { fetchInvoiceLink, fetchInvoices, type InvoiceItem } from '@/services/api/plan-repo';
import { useThemeColors } from '@/theme/use-theme-colors';

/**
 * Invoices (S6.4, S4.7): the buyer's own, newest first. The PDF is a five-minute presigned link the server mints per tap (`invoice_pdf_pending`
 * until the render job has run); the system browser opens it, so nothing is stored on the device.
 */
export default function InvoicesScreen() {
  const router = useRouter();
  const colors = useThemeColors();
  const insets = useSafeAreaInsets();
  const { t, locale } = useTranslation();
  const on = useFlag('v2_billing');
  const [items, setItems] = useState<InvoiceItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | undefined>();

  const load = useCallback(async () => {
    try {
      setItems(await fetchInvoices());
      setError(undefined);
    } catch (err) {
      setError(planErrorMessage(err, t));
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [t]);

  useFocusEffect(
    useCallback(() => {
      void load();
    }, [load]),
  );

  const open = async (id: string, locale: 'en' | 'am') => {
    setBusy(`${id}:${locale}`);
    setError(undefined);
    try {
      const link = await fetchInvoiceLink(id, locale);
      await Linking.openURL(link.url);
    } catch (err) {
      setError(planErrorMessage(err, t));
    } finally {
      setBusy(null);
    }
  };

  return (
    <SafeAreaView edges={['top']} className="flex-1 bg-neutral-bg">
      <ScreenHeader title={t('invoices.title')} subtitle={t('invoices.subtitle')} onBack={() => router.back()} />
      {loading ? (
        <View className="flex-1 items-center justify-center">
          <ActivityIndicator color={colors.brand.primary} />
        </View>
      ) : (
        <FormScrollView
          showsVerticalScrollIndicator={false}
          refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => { setRefreshing(true); void load(); }} tintColor={colors.brand.primary} />}
          contentContainerStyle={{ padding: 20, paddingBottom: Math.max(insets.bottom, 20) + 24, gap: 12, flexGrow: 1 }}
        >
          <View accessibilityLiveRegion="polite">{error ? <Caption className="text-danger">{error}</Caption> : null}</View>
          {/* With billing off "no invoices" would read as "you have paid nothing": say it is not open. Invoices already issued still show. */}
          {items.length === 0 ? (
            error ? null : (
              <EmptyState icon={FileText} title={t(on ? 'invoices.empty' : 'invoices.unavailable')} description={on ? t('invoices.emptyHint') : undefined} />
            )
          ) : (
            items.map((inv) => (
              <View key={inv.id} className="gap-1 rounded-card border border-card-border bg-card-bg p-4">
                <View className="flex-row items-center justify-between">
                  <Body className="font-semibold">{inv.number}</Body>
                  <Caption>{formatDateLong(Date.parse(inv.issued_at), locale)}</Caption>
                </View>
                <Caption>{t('invoices.billedTo', { name: inv.buyer_name })}</Caption>
                <Caption>{t('invoices.total', { amount: birr(inv.total), vat: birr(inv.vat_amount) })}</Caption>
                {inv.refunded_at ? <Caption className="text-danger">{t('invoices.refunded', { date: formatDateLong(Date.parse(inv.refunded_at), locale) })}</Caption> : null}
                <View className="flex-row gap-2 pt-2">
                  <View className="flex-1">
                    <Button label={t('invoices.pdfEn')} variant="secondary" disabled={busy !== null || !inv.has_pdf} loading={busy === `${inv.id}:en`} onPress={() => void open(inv.id, 'en')} />
                  </View>
                  <View className="flex-1">
                    <Button label={t('invoices.pdfAm')} variant="secondary" disabled={busy !== null || !inv.has_pdf} loading={busy === `${inv.id}:am`} onPress={() => void open(inv.id, 'am')} />
                  </View>
                </View>
                {!inv.has_pdf ? <Caption>{t('invoices.pdfPending')}</Caption> : null}
              </View>
            ))
          )}
          <BilledToForm />
        </FormScrollView>
      )}
    </SafeAreaView>
  );
}
