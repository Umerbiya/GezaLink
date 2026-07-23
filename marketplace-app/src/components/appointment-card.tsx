import { Clock, ChevronRight, MapPin } from 'lucide-react-native';
import { Pressable, View } from 'react-native';

import { Badge } from '@/components/ui/badge';
import { Body, Caption } from '@/components/ui/typography';
import { appointmentDisplayStage, isAppointmentExpired } from '@/lib/appointment-status';
import { formatAppointmentDate, formatAppointmentTime } from '@/lib/date';
import { useTranslation } from '@/providers/locale-provider';
import { useThemeColors } from '@/theme/use-theme-colors';
import type { Appointment } from '@/types/appointment';

interface AppointmentCardProps {
  appointment: Appointment;
  onPress?: () => void;
}

export function AppointmentCard({ appointment, onPress }: AppointmentCardProps) {
  const colors = useThemeColors();
  const { t } = useTranslation();
  const expired = isAppointmentExpired(appointment);
  const config = appointmentDisplayStage(appointment);
  const StatusIcon = config.icon;
  const iconColor =
    expired || appointment.status === 'cancelled'
      ? colors.danger
      : appointment.rawStatus === 'completed'
        ? '#22c55e'
        : colors.brand.primary;

  return (
    <Pressable
      accessibilityRole="button"
      onPress={onPress}
      className="gap-3 rounded-card border border-card-border bg-card-bg p-4"
      style={({ pressed }) => (pressed ? { opacity: 0.85 } : undefined)}
    >
      {/* Top row: type + status badge */}
      <View className="flex-row items-center justify-between">
        <View className="flex-row items-center gap-2">
          <View className="h-8 w-8 items-center justify-center rounded-full bg-brand-tint">
            <StatusIcon size={16} color={colors.brand.primary} strokeWidth={2} />
          </View>
          <Caption className="font-bold uppercase tracking-wider text-[10px] text-brand-primary">
            {t('appointments.propertyViewing')}
          </Caption>
        </View>
        <Badge tone={config.tone} label={t(config.labelKey)} />
      </View>

      {/* Title */}
      <Body className="font-semibold text-[15px]">{appointment.listingTitle}</Body>

      {/* Details row */}
      <View className="flex-row items-center justify-between">
        <View className="flex-1 flex-row flex-wrap items-center gap-x-4 gap-y-1.5">
          <View className="flex-row items-center gap-1.5">
            <StatusIcon size={14} color={iconColor} strokeWidth={2} />
            <Caption className="font-medium">{formatAppointmentDate(appointment.scheduledAt)}</Caption>
          </View>
          <View className="flex-row items-center gap-1.5">
            <Clock size={14} color={colors.ink.muted} strokeWidth={2} />
            <Caption className="font-medium">{formatAppointmentTime(appointment.scheduledAt)}</Caption>
          </View>
          <View className="flex-row items-center gap-1.5">
            <MapPin size={14} color={colors.ink.muted} strokeWidth={2} />
            <Caption className="font-medium">{appointment.subcity}</Caption>
          </View>
        </View>
        <ChevronRight size={16} color={colors.ink.muted} strokeWidth={2} />
      </View>
    </Pressable>
  );
}
