import { useRouter } from 'expo-router';
import { ArrowLeft, BadgeCheck, Clock, Phone, ShieldCheck } from 'lucide-react-native';
import { useEffect, useState } from 'react';
import {
  ActivityIndicator,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { Button } from '@/components/ui/button';
import { IconButton } from '@/components/ui/icon-button';
import { InputField } from '@/components/ui/input-field';
import { Body, Caption, Heading } from '@/components/ui/typography';
import { cn } from '@/lib/cn';
import { isValidEthiopianPhone } from '@/lib/phone';
import { getPhone } from '@/lib/user';
import {
  applyForBroker,
  fetchBrokerDashboard,
  fetchBrokerStatus,
  friendlyBrokerError,
} from '@/services/supabase/broker-repo';
import { fetchSubCities } from '@/services/supabase/geography-repo';
import { useAuth } from '@/providers/auth-provider';
import { useThemeColors } from '@/theme/use-theme-colors';
import type { BrokerDashboard, SubCityOption } from '@/types/listing-management';

function StatCard({ label, value }: { label: string; value: string | number }) {
  return (
    <View className="flex-1 gap-1 rounded-card border border-card-border bg-card-bg p-4">
      <Heading level="h2" className="text-brand-dark">
        {value}
      </Heading>
      <Caption>{label}</Caption>
    </View>
  );
}

function Chip({ label, active, onPress }: { label: string; active: boolean; onPress: () => void }) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ selected: active }}
      onPress={onPress}
      className={cn(
        'rounded-pill border px-4 py-2',
        active ? 'border-brand-primary bg-brand-primary' : 'border-card-border bg-card-bg',
      )}
      style={({ pressed }) => (pressed ? { opacity: 0.8 } : undefined)}
    >
      <Caption className={cn('font-semibold', active ? 'text-white' : 'text-ink')}>{label}</Caption>
    </Pressable>
  );
}

export default function BrokerHubScreen() {
  const colors = useThemeColors();
  const router = useRouter();
  const { user } = useAuth();

  const [loading, setLoading] = useState(true);
  const [isBroker, setIsBroker] = useState(false);
  const [pending, setPending] = useState(false);
  const [dashboard, setDashboard] = useState<BrokerDashboard | null>(null);

  // Application form state
  const [phone, setPhone] = useState(() => getPhone(user));
  const [subCityId, setSubCityId] = useState<string | undefined>();
  const [note, setNote] = useState('');
  const [subCities, setSubCities] = useState<SubCityOption[]>([]);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | undefined>();

  useEffect(() => {
    let active = true;
    void (async () => {
      try {
        const status = await fetchBrokerStatus();
        if (!active) return;
        const broker = status.role === 'local_broker';
        setIsBroker(broker);
        setPending(status.applicationStatus === 'pending');
        if (broker) {
          setDashboard(await fetchBrokerDashboard());
        } else if (status.applicationStatus !== 'pending') {
          setSubCities(await fetchSubCities());
        }
      } catch (err) {
        if (active) setError(friendlyBrokerError(err));
      } finally {
        if (active) setLoading(false);
      }
    })();
    return () => {
      active = false;
    };
  }, []);

  const canApply = isValidEthiopianPhone(phone) && !!subCityId;

  const handleApply = async () => {
    if (!canApply || !subCityId) {
      setError('Enter a valid phone number and choose your area.');
      return;
    }
    setError(undefined);
    setSubmitting(true);
    try {
      await applyForBroker(phone, subCityId, note);
      setSubmitting(false);
      setPending(true);
    } catch (err) {
      setSubmitting(false);
      setError(friendlyBrokerError(err));
    }
  };

  return (
    <SafeAreaView edges={['top']} className="flex-1 bg-neutral-bg">
      <View className="flex-row items-center gap-2 px-4 pb-1 pt-2">
        <IconButton
          accessibilityLabel="Go back"
          onPress={() => router.back()}
          icon={<ArrowLeft size={22} color={colors.ink.DEFAULT} strokeWidth={2} />}
        />
        <Heading level="h3">Broker Hub</Heading>
      </View>

      {loading ? (
        <View className="flex-1 items-center justify-center">
          <ActivityIndicator color={colors.brand.primary} />
        </View>
      ) : isBroker && dashboard ? (
        <ScrollView showsVerticalScrollIndicator={false} contentContainerStyle={{ padding: 20, gap: 16 }}>
          <View className="gap-3 rounded-card bg-brand-primary p-5">
            <View className="flex-row items-center gap-2">
              <BadgeCheck size={20} color={colors.white} strokeWidth={2} />
              <Heading level="h3" className="text-white">
                {dashboard.fullName}
              </Heading>
            </View>
            <Caption className="text-white/85">
              {dashboard.tier[0].toUpperCase() + dashboard.tier.slice(1)} broker ·{' '}
              {dashboard.subcityName} · ★ {dashboard.performanceRating}
            </Caption>
          </View>

          <View className="flex-row gap-3">
            <StatCard label="Live listings" value={dashboard.activeListings} />
            <StatCard label="In review" value={dashboard.pendingListings} />
            <StatCard label="Drafts" value={dashboard.draftListings} />
          </View>

          {dashboard.complianceFlag ? (
            <View className="flex-row items-start gap-2 rounded-field bg-danger-bg p-3">
              <ShieldCheck size={16} color={colors.danger} strokeWidth={2} />
              <Body muted className="flex-1 text-[13px] leading-[19px] text-danger">
                Your account is flagged for compliance review. Listing actions are paused until an
                admin clears it.
              </Body>
            </View>
          ) : null}

          <Button label="Manage my listings" variant="secondary" onPress={() => router.push('/owner')} />
        </ScrollView>
      ) : pending ? (
        <View className="flex-1 items-center justify-center gap-3 px-10">
          <View className="h-16 w-16 items-center justify-center rounded-full bg-brand-tint">
            <Clock size={26} color={colors.brand.primary} strokeWidth={2} />
          </View>
          <Body className="text-center font-semibold">Application under review</Body>
          <Caption className="text-center leading-[17px]">
            Thanks for applying to become a Gezalink broker. A subcity admin will review your
            application and activate your account. You&apos;ll be notified once it&apos;s approved.
          </Caption>
        </View>
      ) : (
        <KeyboardAvoidingView className="flex-1" behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
          <ScrollView
            keyboardShouldPersistTaps="handled"
            showsVerticalScrollIndicator={false}
            contentContainerStyle={{ padding: 20, gap: 20, paddingBottom: 40 }}
          >
            <View className="gap-2">
              <Heading level="h2">Become a broker</Heading>
              <Body muted>
                Source and manage listings on behalf of owners and earn commission on closed deals.
                Apply below — a subcity admin reviews and activates broker accounts.
              </Body>
            </View>

            <InputField
              label="Contact phone"
              value={phone}
              onChangeText={setPhone}
              keyboardType="phone-pad"
              leftIcon={<Phone size={18} color={colors.ink.muted} strokeWidth={2} />}
            />

            <View className="gap-2">
              <Body className="text-[14px] font-semibold">Primary area</Body>
              <View className="flex-row flex-wrap gap-2">
                {subCities.map((s) => (
                  <Chip
                    key={s.id}
                    label={s.subcityName}
                    active={subCityId === s.id}
                    onPress={() => setSubCityId(s.id)}
                  />
                ))}
              </View>
            </View>

            <InputField
              label="Tell us about your experience — optional"
              value={note}
              onChangeText={setNote}
              multiline
              autoCapitalize="sentences"
            />

            {error ? <Caption className="text-danger">{error}</Caption> : null}

            <Button
              label="Submit application"
              size="lg"
              loading={submitting}
              disabled={!canApply || submitting}
              onPress={handleApply}
            />
          </ScrollView>
        </KeyboardAvoidingView>
      )}
    </SafeAreaView>
  );
}
