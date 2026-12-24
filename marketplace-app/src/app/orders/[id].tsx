import { useFocusEffect, useLocalSearchParams, useRouter } from 'expo-router';
import { Camera, Check, Clock, Hourglass, ImagePlus, Landmark, Share2, TriangleAlert } from 'lucide-react-native';
import { useCallback, useEffect, useState } from 'react';
import { ActivityIndicator, Alert, Pressable, Share, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { Section } from '@/components/lister/form-bits';
import { Button } from '@/components/ui/button';
import { InputField } from '@/components/ui/input-field';
import { FormScrollView } from '@/components/ui/keyboard-aware-scroll-view';
import { ScreenHeader } from '@/components/ui/screen-header';
import { Body, Caption } from '@/components/ui/typography';
import { cn } from '@/lib/cn';
import { orderBodyKey, orderSubject, orderTitleKey } from '@/lib/orders';
import { takeRecovered } from '@/lib/pending-capture';
import { errorCode, listingErrorMessage } from '@/lib/listing-errors';
import { birr, PAYABLE_STATUSES, parsePaidAt, REJECTION_CODES, todayText } from '@/lib/posting-fee';
import type { MessageKey } from '@/i18n/messages';
import { useTranslation } from '@/providers/locale-provider';
import { cancelSubmission } from '@/services/api/my-listings-repo';
import {
  cancelOrder,
  captureReceipt,
  fetchPaymentInstructions,
  pickReceipt,
  recoveredReceipt,
  sendReceipt,
  type PaymentInstructions,
  type PickResult,
  type ReceiptPhoto,
} from '@/services/api/orders-repo';
import { useThemeColors } from '@/theme/use-theme-colors';

/**
 * How to pay a posting fee (S4.4), the app's twin of the portal's `/dashboard/orders/<id>`: the order's reference (large, selectable,
 * shareable: it goes in the bank transfer's reason, and it is how Finance matches the transfer), the company's accounts, and the
 * receipt, photographed or chosen and uploaded to the private bucket. The reference and the account numbers are selectable text
 * with a Share button (which has Copy in its sheet); a one-tap copy button needs `expo-clipboard`, a native module, and waits for
 * the next store build.
 */
export default function OrderScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const router = useRouter();
  const colors = useThemeColors();
  const { t, locale } = useTranslation();
  const [data, setData] = useState<PaymentInstructions | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | undefined>();
  const [photo, setPhoto] = useState<ReceiptPhoto | null>(null);
  const [payerName, setPayerName] = useState('');
  const [payerBank, setPayerBank] = useState('');
  const [paidOn, setPaidOn] = useState(todayText());
  const [bankRef, setBankRef] = useState('');
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | undefined>();

  const load = useCallback(async () => {
    try {
      setData(await fetchPaymentInstructions(id));
      setLoadError(undefined);
    } catch (err) {
      setLoadError(errorCode(err) === 'order_not_found' ? t('orders.notFound') : listingErrorMessage(err, t));
    } finally {
      setLoading(false);
    }
  }, [id, t]);

  useFocusEffect(
    useCallback(() => {
      void load();
    }, [load]),
  );

  useEffect(() => {
    const assets = takeRecovered('receipt', id);
    if (assets) void recoveredReceipt(assets).then((p) => p && setPhoto(p));
  }, [id]);

  const share = (value: string) => void Share.share({ message: value }).catch(() => undefined);

  const choose = async (pick: () => Promise<PickResult>) => {
    const r = await pick();
    if ('photo' in r) {
      setPhoto(r.photo);
      setProblem(undefined);
    } else if ('denied' in r) {
      Alert.alert(t(r.denied === 'camera' ? 'orders.receipt.cameraDenied' : 'orders.receipt.libraryDenied'));
    }
  };

  const submit = async () => {
    if (!data) return;
    const paidAt = parsePaidAt(paidOn);
    if (!photo) return setProblem(t('orders.receipt.needPhoto'));
    if (!payerName.trim()) return setProblem(t('listingError.invalid_payer_name'));
    if (!paidAt) return setProblem(t('listingError.invalid_paid_at'));
    setBusy(true);
    setProblem(undefined);
    try {
      await sendReceipt(data.order.id, photo, { payerName, payerBank, paidAt, bankReference: bankRef });
      setPhoto(null);
      Alert.alert(t('orders.receipt.sent'));
      await load();
    } catch (err) {
      setProblem(listingErrorMessage(err, t));
    } finally {
      setBusy(false);
    }
  };

  const cancel = () => {
    if (!data) return;
    const { order, listing } = data;
    const subject = orderSubject(order.items);
    Alert.alert(listing ? t('orders.cancelConfirmListing') : t('orders.cancelConfirm'), undefined, [
      { text: t('orders.cancelNo'), style: 'cancel' },
      {
        text: t('orders.cancelYes'),
        style: 'destructive',
        onPress: () =>
          void (async () => {
            setBusy(true);
            try {
              // a posting fee goes back to a draft with its listing; any other order is cancelled on its own
              if (listing?.status === 'pending_payment') await cancelSubmission(listing.id);
              else await cancelOrder(order.id);
              router.replace(subject === 'plan' ? '/plan' : '/my-listings');
            } catch (err) {
              setProblem(listingErrorMessage(err, t));
            } finally {
              setBusy(false);
            }
          })(),
      },
    ]);
  };

  if (loading || loadError || !data) {
    return (
      <SafeAreaView edges={['top']} className="flex-1 bg-neutral-bg">
        <ScreenHeader title={t('orders.title')} onBack={() => router.back()} />
        <View className="flex-1 items-center justify-center gap-3 px-8">
          {loading ? <ActivityIndicator /> : <Body className="text-center">{loadError}</Body>}
          {loadError ? <Button label={t('common.retry')} variant="secondary" onPress={() => { setLoading(true); void load(); }} /> : null}
        </View>
      </SafeAreaView>
    );
  }

  const { order, accounts, listing } = data;
  const payable = (PAYABLE_STATUSES as readonly string[]).includes(order.status);
  const StatusIcon = order.status === 'confirmed' ? Check : order.status === 'payment_submitted' ? Hourglass : order.status === 'rejected' ? TriangleAlert : Clock;
  const reason = order.rejection_reason && (REJECTION_CODES as readonly string[]).includes(order.rejection_reason) ? order.rejection_reason : 'other';
  // a plan or a boost is not a posting: its heading and its words say so (the web's ACC-08)
  const subject = orderSubject(order.items);
  const due = new Date(order.expires_at).toLocaleString(locale === 'am' ? 'am-ET' : 'en-GB', { dateStyle: 'medium', timeStyle: 'short' });

  return (
    <SafeAreaView edges={['top']} className="flex-1 bg-neutral-bg">
      <ScreenHeader title={t(orderTitleKey(subject))} subtitle={listing ? t('orders.forListing', { title: listing.title }) : undefined} onBack={() => router.back()} />
      <FormScrollView style={{ flex: 1 }} contentContainerStyle={{ padding: 20, gap: 16, paddingBottom: 32 }}>
        <View className={cn('gap-1 rounded-card border p-4', order.status === 'rejected' ? 'border-danger bg-danger-bg' : 'border-card-border bg-card-bg')}>
          <View className="flex-row items-center gap-2">
            <StatusIcon size={18} color={order.status === 'rejected' ? colors.danger : colors.brand.primary} strokeWidth={2.2} />
            <Body className="font-semibold">{t(`orders.status.${order.status}.title` as MessageKey)}</Body>
          </View>
          <Caption className="text-ink-secondary">{t(orderBodyKey(subject, order.status))}</Caption>
          {order.status === 'rejected' ? <Caption className="font-semibold text-danger">{t(`orders.rejectedReason.${reason}` as MessageKey)}</Caption> : null}
          {order.status === 'awaiting_payment' ? <Caption>{t('orders.payBefore', { date: due })}</Caption> : null}
        </View>

        <Section title={t('orders.reference.label')} hint={t('orders.reference.hint')}>
          <View className="flex-row flex-wrap items-center justify-between gap-3">
            <Text
              selectable
              accessibilityLabel={t('orders.reference.spoken', { reference: data.reference.split('').join(' ') })}
              className="text-ink text-[34px] font-bold tracking-[6px]"
            >
              {data.reference}
            </Text>
            <Button label={t('orders.share')} variant="secondary" leftIcon={<Share2 size={16} color={colors.brand.dark} strokeWidth={2.2} />} onPress={() => share(data.reference)} />
          </View>
          <View className="flex-row justify-between border-t border-card-border pt-3">
            <View>
              <Caption>{t('orders.amount')}</Caption>
              <Body className="text-[18px] font-bold">{t('posting.price', { amount: birr(order.total) })}</Body>
            </View>
            <View className="items-end">
              <Caption>{t('orders.vat')}</Caption>
              <Body>{t('posting.price', { amount: birr(order.vat_amount) })}</Body>
            </View>
          </View>
        </Section>

        {payable ? (
          <Section title={t('orders.accounts.title')}>
            {accounts.length === 0 ? <Caption>{t('orders.accounts.none')}</Caption> : null}
            {accounts.map((a) => (
              <View key={a.id} className="flex-row items-center justify-between gap-3 rounded-field border border-card-border p-3">
                <View className="flex-1 gap-0.5">
                  <View className="flex-row items-center gap-1.5">
                    <Landmark size={14} color={colors.brand.primary} strokeWidth={2.2} />
                    <Body className="font-semibold">{a.bank_name}</Body>
                  </View>
                  <Caption>{t('orders.accounts.holder', { name: a.account_name })}</Caption>
                  <Text selectable className="text-ink text-[16px] font-medium">{a.account_number}</Text>
                </View>
                <Pressable accessibilityRole="button" accessibilityLabel={t('orders.accounts.shareLabel', { bank: a.bank_name })} onPress={() => share(a.account_number)} hitSlop={10}>
                  <Share2 size={20} color={colors.brand.primary} strokeWidth={2.2} />
                </Pressable>
              </View>
            ))}
          </Section>
        ) : null}

        {payable ? (
          <Section title={data.receipt_uploaded ? t('orders.receipt.replaceTitle') : t('orders.receipt.title')} hint={t('orders.receipt.hint')}>
            <View className="gap-3">
              <View>
                <Button label={t('orders.receipt.take')} variant="secondary" leftIcon={<Camera size={16} color={colors.brand.dark} strokeWidth={2.2} />} onPress={() => void choose(() => captureReceipt(id))} disabled={busy} />
              </View>
              <View>
                <Button label={t('orders.receipt.choose')} variant="secondary" leftIcon={<ImagePlus size={16} color={colors.brand.dark} strokeWidth={2.2} />} onPress={() => void choose(pickReceipt)} disabled={busy} />
              </View>
            </View>
            {photo ? <Caption className="text-brand-dark">{t('orders.receipt.chosen', { kb: Math.max(1, Math.round(photo.sizeBytes / 1024)) })}</Caption> : null}
            <InputField label={t('orders.receipt.payerName')} value={payerName} onChangeText={setPayerName} autoComplete="name" maxLength={160} />
            <InputField label={t('orders.receipt.payerBank')} value={payerBank} onChangeText={setPayerBank} maxLength={120} />
            <InputField label={t('orders.receipt.paidOn')} value={paidOn} onChangeText={setPaidOn} keyboardType="numbers-and-punctuation" maxLength={16} />
            <InputField label={t('orders.receipt.bankReference')} value={bankRef} onChangeText={setBankRef} maxLength={120} />
            {problem ? (
              <View className="rounded-field border border-danger bg-danger-bg px-4 py-3">
                <Caption className="text-danger">{problem}</Caption>
              </View>
            ) : null}
            <Button label={busy ? t('orders.receipt.sending') : data.receipt_uploaded ? t('orders.receipt.replace') : t('orders.receipt.send')} onPress={() => void submit()} disabled={busy} />
          </Section>
        ) : null}

        {order.status === 'awaiting_payment' ? <Button label={t('orders.cancel')} variant="ghost" onPress={cancel} disabled={busy} /> : null}
        {order.status === 'payment_submitted' ? <Caption className="text-center">{t('orders.cancelBlocked')}</Caption> : null}
        {subject === 'plan' ? (
          <Button label={t('orders.toPlan')} variant="secondary" onPress={() => router.replace('/plan')} />
        ) : (
          <Button label={t('orders.toListings')} variant="secondary" onPress={() => router.replace('/my-listings')} />
        )}
      </FormScrollView>
    </SafeAreaView>
  );
}
