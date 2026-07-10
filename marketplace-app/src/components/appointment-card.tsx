import { Calendar, CheckCircle2, Clock, MapPin, XCircle } from 'lucide-react-native';
import { Pressable, View } from 'react-native';

import { Badge } from '@/components/ui/badge';
import { Body, Caption } from '@/components/ui/typography';
import { useThemeColors } from '@/theme/use-theme-colors';
import type { Appointment } from '@/types/appointment';

interface AppointmentCardProps {
  appointment: Appointment;
  onPress?: () => void;
}

function formatDate(ts: number): string {
  const date = new Date(ts);
  const now = new Date();
  const tomorrow = new Date();
  tomorrow.setDate(now.getDate() + 1);

  const isToday = date.toDateString() === now.toDateString();
  const isTomorrow = date.toDateString() === tomorrow.toDateString();

  if (isToday) return 'Today';
  if (isTomorrow) return 'Tomorrow';
  return date.toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' });
}

function formatTime(ts: number): string {
  return new Date(ts).toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit' });
}

const statusConfig: Record<Appointment['status'], { tone: 'brand' | 'neutral' | 'gold'; label: string }> = {
  upcoming: { tone: 'brand', label: 'Confirmed' },
  completed: { tone: 'neutral', label: 'Completed' },
  cancelled: { tone: 'neutral', label: 'Cancelled' },
};

export function AppointmentCard({ appointment, onPress }: AppointmentCardProps) {
  const colors = useThemeColors();
  const config = statusConfig[appointment.status];

  const StatusIcon =
    appointment.status === 'completed'
      ? CheckCircle2
      : appointment.status === 'cancelled'
        ? XCircle
        : Clock;
  const iconColor =
    appointment.status === 'completed'
      ? '#22c55e'
      : appointment.status === 'cancelled'
        ? colors.danger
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
            <Calendar size={16} color={colors.brand.primary} strokeWidth={2} />
          </View>
          <Caption className="font-bold uppercase tracking-wider text-[10px] text-brand-primary">
            Property Viewing
          </Caption>
        </View>
        <Badge tone={config.tone} label={config.label} />
      </View>

      {/* Title */}
      <Body className="font-semibold text-[15px]">{appointment.listingTitle}</Body>

      {/* Details row */}
      <View className="flex-row items-center gap-4">
        <View className="flex-row items-center gap-1.5">
          <StatusIcon size={14} color={iconColor} strokeWidth={2} />
          <Caption className="font-medium">{formatDate(appointment.scheduledAt)}</Caption>
        </View>
        <View className="flex-row items-center gap-1.5">
          <Clock size={14} color={colors.ink.muted} strokeWidth={2} />
          <Caption className="font-medium">{formatTime(appointment.scheduledAt)}</Caption>
        </View>
        <View className="flex-row items-center gap-1.5">
          <MapPin size={14} color={colors.ink.muted} strokeWidth={2} />
          <Caption className="font-medium">{appointment.subcity}</Caption>
        </View>
      </View>
    </Pressable>
  );
}
