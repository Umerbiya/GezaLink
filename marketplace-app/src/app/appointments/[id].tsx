import { Image } from 'expo-image';
import { useLocalSearchParams, useRouter } from 'expo-router';
import {
  Calendar,
  Check,
  ChevronLeft,
  ChevronRight,
  Clock,
  MapPin,
  MessageCircle,
  Phone,
  Send,
  Tag,
  User,
} from 'lucide-react-native';
import { useState } from 'react';
import { Alert, Linking, Pressable, ScrollView, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { AdvisorCard } from '@/components/advisor-card';
import { Button } from '@/components/ui/button';
import { Body, Caption, Heading } from '@/components/ui/typography';
import { appConfig } from '@/config/app-config';
import {
  appointmentStageIndex,
  appointmentStageOrder,
  cancelReasonKey,
  isCancelledStage,
} from '@/lib/appointment-state';
import {
  appointmentDisplayStage,
  appointmentStages,
  isAppointmentExpired,
} from '@/lib/appointment-status';
import { cn } from '@/lib/cn';
import { formatAppointmentDateLong, formatAppointmentTime } from '@/lib/date';
import { formatPriceCompact } from '@/lib/format';
import { useAppointments } from '@/providers/appointments-provider';
import { useTranslation } from '@/providers/locale-provider';
import { useThemeColors } from '@/theme/use-theme-colors';
import type { AppointmentRawStatus } from '@/types/appointment';
import type { IconComponent } from '@/types/icon';

/** Detail row: icon + label + value, used in the "Viewing details" card. */
function DetailRow({
  icon: Icon,
  label,
  value,
}: {
  icon: IconComponent;
  label: string;
  value: string;
}) {
  const colors = useThemeColors();
  return (
    <View className="flex-row items-center gap-3 py-3">
      <View className="h-9 w-9 items-center justify-center rounded-full bg-brand-tint">
        <Icon size={16} color={colors.brand.primary} strokeWidth={2} />
      </View>
      <View className="flex-1">
        <Caption>{label}</Caption>
        <Body className="font-semibold text-[14px]">{value}</Body>
      </View>
    </View>
  );
}

/** Horizontal progress stepper across requested → confirmed → completed. */
function StageStepper({ current }: { current: AppointmentRawStatus }) {
  const colors = useThemeColors();
  const { t } = useTranslation();
  const currentIndex = appointmentStageIndex(current);

  return (
    <View className="flex-row items-start">
      {appointmentStageOrder.map((stage, i) => {
        const reached = i <= currentIndex;
        const isLast = i === appointmentStageOrder.length - 1;
        return (
          <View key={stage} className={isLast ? 'items-center' : 'flex-1 items-center'}>
            <View className="w-full flex-row items-center">
              <View
                className="h-7 w-7 items-center justify-center rounded-full"
                style={{
                  backgroundColor: reached ? colors.brand.primary : colors.card.border,
                }}
              >
                {reached ? (
                  <Check size={14} color={colors.white} strokeWidth={2.5} />
                ) : (
                  <Caption className="font-bold">{i + 1}</Caption>
                )}
              </View>
              {!isLast ? (
                <View
                  className="mx-1 h-0.5 flex-1"
                  style={{ backgroundColor: i < currentIndex ? colors.brand.primary : colors.card.border }}
                />
              ) : null}
            </View>
            <Caption
              className="mt-1.5 text-center text-[10px] font-semibold"
              style={{ color: reached ? colors.ink.DEFAULT : colors.ink.muted }}
            >
              {t(appointmentStages[stage].labelKey)}
            </Caption>
          </View>
        );
      })}
    </View>
  );
}

/** One reschedule channel (Call / WhatsApp / Telegram) in the expired-appointment card. */
function ChannelButton({
  icon: Icon,
  label,
  onPress,
}: {
  icon: IconComponent;
  label: string;
  onPress: () => void;
}) {
  const colors = useThemeColors();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      onPress={onPress}
      className="flex-1 items-center gap-1.5 rounded-field border border-card-border bg-neutral-bg py-3"
      style={({ pressed }) => (pressed ? { opacity: 0.85 } : undefined)}
    >
      <Icon size={20} color={colors.brand.primary} strokeWidth={2} />
      <Caption className="font-semibold text-[12px]">{label}</Caption>
    </Pressable>
  );
}

export default function AppointmentDetailScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const router = useRouter();
  const colors = useThemeColors();
  const { t } = useTranslation();
  const { getById, hydrated, cancelAppointment } = useAppointments();
  const [cancelling, setCancelling] = useState(false);

  const appointment = typeof id === 'string' ? getById(id) : undefined;

  const handleCancel = () => {
    if (!appointment) return;
    Alert.alert(t('appointments.cancelTitle'), t('appointments.cancelBody'), [
      { text: t('appointments.keepIt'), style: 'cancel' },
      {
        text: t('appointments.cancelConfirm'),
        style: 'destructive',
        onPress: () => {
          setCancelling(true);
          cancelAppointment(appointment.id)
            .catch((err: unknown) => {
              const notCancellable =
                err instanceof Object && 'message' in err && err.message === 'showing_not_cancellable';
              Alert.alert(
                t('appointments.cancelFailed'),
                t(notCancellable ? 'appointments.cancelNotAllowedBody' : 'appointments.cancelFailedBody'),
              );
            })
            .finally(() => setCancelling(false));
        },
      },
    ]);
  };

  const callSupport = () =>
    Linking.openURL(`tel:${appConfig.callCenterPhone}`).catch(() =>
      Alert.alert(
        t('appointments.callFailed'),
        t('appointments.callFailedBody', { phone: appConfig.callCenterPhone }),
      ),
    );

  const openReschedule = (channel: 'call' | 'whatsapp' | 'telegram') => {
    const waNumber = appConfig.callCenterWhatsApp.replace(/[^0-9]/g, '');
    const url =
      channel === 'call'
        ? `tel:${appConfig.callCenterPhone}`
        : channel === 'whatsapp'
          ? `https://wa.me/${waNumber}`
          : `https://t.me/${appConfig.callCenterTelegram}`;
    Linking.openURL(url).catch(() =>
      Alert.alert(
        t('appointments.callFailed'),
        t('appointments.callFailedBody', { phone: appConfig.callCenterPhone }),
      ),
    );
  };

  if (hydrated && !appointment) {
    return (
      <SafeAreaView edges={['top']} className="flex-1 items-center justify-center gap-4 bg-neutral-bg p-8">
        <Body className="font-semibold">{t('appointments.notFound')}</Body>
        <Button label={t('common.goBack')} variant="secondary" onPress={() => router.back()} />
      </SafeAreaView>
    );
  }

  if (!appointment) {
    return <SafeAreaView edges={['top']} className="flex-1 bg-neutral-bg" />;
  }

  const expired = isAppointmentExpired(appointment);
  const stage = appointmentDisplayStage(appointment);
  const stageLabel = t(stage.labelKey);
  // A cancelled viewing says why when the server recorded a reason the customer should know.
  const reasonKey = appointment.rawStatus === 'cancelled' ? cancelReasonKey(appointment.cancelReason) : null;
  const stageDescription = t(reasonKey ?? stage.descriptionKey);
  const StageIcon = stage.icon;
  const cancelled = isCancelledStage(appointment.rawStatus);
  const completed = appointment.rawStatus === 'completed';
  // Only before the visit starts (the server refuses once it is under way) — an expired
  // viewing is rescheduled with the advisor / call center instead.
  const canCancel =
    (appointment.rawStatus === 'requested' || appointment.rawStatus === 'confirmed') && !expired;
  const priceUnit = appointment.purpose === 'sale' ? 'sale' : 'month';

  const heroBgClass =
    cancelled || expired ? 'bg-danger-bg' : completed ? 'bg-card-border' : 'bg-brand-tint';
  const heroIconColor =
    cancelled || expired ? colors.danger : completed ? colors.success : colors.brand.primary;

  return (
    <SafeAreaView edges={['top']} className="flex-1 bg-neutral-bg">
      {/* Header */}
      <View className="flex-row items-center gap-3 px-5 pb-3 pt-2">
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t('common.goBack')}
          onPress={() => router.back()}
          className="h-10 w-10 items-center justify-center rounded-full bg-card-bg border border-card-border"
        >
          <ChevronLeft size={20} color={colors.ink.DEFAULT} strokeWidth={2} />
        </Pressable>
        <Heading level="h2">{t('appointments.detailTitle')}</Heading>
      </View>

      <ScrollView
        showsVerticalScrollIndicator={false}
        contentContainerStyle={{ padding: 20, gap: 16, paddingBottom: 48 }}
      >
        {/* Status hero */}
        <View className="items-center gap-3 rounded-card border border-card-border bg-card-bg p-6">
          <View className={cn('h-14 w-14 items-center justify-center rounded-full', heroBgClass)}>
            <StageIcon size={26} color={heroIconColor} strokeWidth={2} />
          </View>
          <View className="items-center gap-1">
            <Heading level="h3">{stageLabel}</Heading>
            <Body muted className="text-center text-[13px] leading-[19px]">
              {stageDescription}
            </Body>
          </View>
          {!cancelled && !expired ? (
            <View className="mt-1 flex-row items-center gap-1.5 rounded-pill bg-brand-tint px-3 py-1.5">
              <Calendar size={13} color={colors.brand.primary} strokeWidth={2} />
              <Caption className="font-semibold text-brand-primary">
                {formatAppointmentDateLong(appointment.scheduledAt)} ·{' '}
                {formatAppointmentTime(appointment.scheduledAt)}
              </Caption>
            </View>
          ) : null}
        </View>

        {/* Reschedule via call center — an expired viewing can no longer be attended. */}
        {expired ? (
          <View className="gap-3 rounded-card border border-card-border bg-card-bg p-5">
            <View className="gap-1">
              <Body className="font-semibold text-[15px]">{t('appointments.reschedule.title')}</Body>
              <Caption>{t('appointments.reschedule.body')}</Caption>
            </View>
            <View className="flex-row gap-2">
              <ChannelButton
                icon={Phone}
                label={t('appointments.reschedule.call')}
                onPress={() => openReschedule('call')}
              />
              <ChannelButton
                icon={MessageCircle}
                label={t('appointments.reschedule.whatsapp')}
                onPress={() => openReschedule('whatsapp')}
              />
              <ChannelButton
                icon={Send}
                label={t('appointments.reschedule.telegram')}
                onPress={() => openReschedule('telegram')}
              />
            </View>
          </View>
        ) : null}

        {/* Stage stepper — hidden for terminal (cancelled) and expired appointments. */}
        {!cancelled && !expired ? (
          <View className="rounded-card border border-card-border bg-card-bg p-5">
            <StageStepper current={appointment.rawStatus} />
          </View>
        ) : null}

        {/* Listing summary */}
        <Pressable
          accessibilityRole="button"
          onPress={() => router.push({ pathname: '/listing/[id]', params: { id: appointment.listingId } })}
          className="flex-row items-center gap-3 rounded-card border border-card-border bg-card-bg p-3"
          style={({ pressed }) => (pressed ? { opacity: 0.85 } : undefined)}
        >
          <Image
            source={{ uri: appointment.listingImage }}
            style={{ width: 64, height: 64, borderRadius: 14 }}
            contentFit="cover"
            transition={200}
            alt={`Photo of ${appointment.listingTitle}`}
          />
          <View className="flex-1 gap-0.5">
            <Body className="font-semibold text-[14px]" numberOfLines={1}>
              {appointment.listingTitle}
            </Body>
            <View className="flex-row items-center gap-1">
              <MapPin size={12} color={colors.ink.muted} strokeWidth={2} />
              <Caption numberOfLines={1}>
                {appointment.subcity}, {appointment.city}
              </Caption>
            </View>
            {appointment.price != null ? (
              <Caption className="font-bold text-brand-primary">
                {formatPriceCompact(appointment.price, priceUnit)}
              </Caption>
            ) : null}
          </View>
          <ChevronRight size={18} color={colors.ink.muted} strokeWidth={2} />
        </Pressable>

        {/* The customer's advisor — the requirement's current advisor, so a reassignment shows here. */}
        {appointment.advisor ? (
          <AdvisorCard
            name={appointment.advisor.name}
            phone={appointment.advisor.phone}
            subtitle={t('appointments.advisorSubtitle')}
            showTrustFooter={false}
          />
        ) : null}

        {/* Viewing details */}
        <View className="rounded-card border border-card-border bg-card-bg px-4">
          <DetailRow icon={Calendar} label={t('appointments.date')} value={formatAppointmentDateLong(appointment.scheduledAt)} />
          <View className="h-px bg-card-border" />
          <DetailRow icon={Clock} label={t('appointments.time')} value={formatAppointmentTime(appointment.scheduledAt)} />
          <View className="h-px bg-card-border" />
          <DetailRow icon={Tag} label={t('appointments.type')} value={t('appointments.propertyViewing')} />
          {appointment.executorName ? (
            <>
              <View className="h-px bg-card-border" />
              <DetailRow icon={User} label={t('appointments.shownBy')} value={appointment.executorName} />
            </>
          ) : null}
        </View>

        {/* Actions */}
        <View className="gap-3">
          <Button
            label={t('appointments.viewListing')}
            variant="secondary"
            fullWidth
            onPress={() => router.push({ pathname: '/listing/[id]', params: { id: appointment.listingId } })}
          />
          {canCancel ? (
            <Button
              label={t('appointments.cancelConfirm')}
              variant="danger"
              fullWidth
              loading={cancelling}
              onPress={handleCancel}
            />
          ) : null}
          <Pressable
            accessibilityRole="button"
            onPress={callSupport}
            className="flex-row items-center justify-center gap-1.5 py-1"
          >
            <Phone size={14} color={colors.ink.muted} strokeWidth={2} />
            <Caption className="text-ink-muted">{t('appointments.needHelp')}</Caption>
          </Pressable>
        </View>
      </ScrollView>
    </SafeAreaView>
  );
}
