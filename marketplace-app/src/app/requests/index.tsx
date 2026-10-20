import { useFocusEffect, useRouter } from 'expo-router';
import { CircleAlert, ClipboardList, RotateCw } from 'lucide-react-native';
import { useCallback, useRef, useState } from 'react';
import { ActivityIndicator, Alert, FlatList, Pressable, RefreshControl, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { AdvisorCard } from '@/components/advisor-card';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { EmptyState } from '@/components/ui/empty-state';
import { ScreenHeader } from '@/components/ui/screen-header';
import { Body, Caption } from '@/components/ui/typography';
import {
  isRequirementOpen,
  requirementCounts,
  requirementStatusKeys,
  requirementStatusTone,
  sortRequirements,
  summarizeRequirement,
} from '@/lib/requirement';
import { useTranslation } from '@/providers/locale-provider';
import { cancelMyRequirement, fetchMyRequirements } from '@/services/api/requirements-repo';
import { useThemeColors } from '@/theme/use-theme-colors';
import type { Requirement } from '@/types/requirement';

type CountKey = ReturnType<typeof requirementCounts>[number]['key'];

function RequirementCard({
  requirement,
  cancelling,
  onCancel,
  onOpenCount,
}: {
  requirement: Requirement;
  cancelling: boolean;
  onCancel: () => void;
  onOpenCount: (key: CountKey) => void;
}) {
  const { t } = useTranslation();
  const open = isRequirementOpen(requirement.status);
  const status = requirementStatusKeys(requirement.status);
  const summary = summarizeRequirement(requirement, t);
  const counts = requirementCounts(requirement, t);

  return (
    <View className="gap-3 rounded-card border border-card-border bg-card-bg p-4">
      <View className="flex-row items-start justify-between gap-3">
        <View className="flex-1 gap-0.5">
          <Body className="font-semibold">{summary.headline}</Body>
          {summary.details.map((line) => (
            <Caption key={line} className="text-ink-secondary">
              {line}
            </Caption>
          ))}
        </View>
        <Badge label={t(status.label)} tone={requirementStatusTone(requirement.status)} />
      </View>

      <Caption className="text-ink-muted">{t(status.hint)}</Caption>

      {open ? (
        requirement.advisor ? (
          <AdvisorCard
            name={requirement.advisor.name}
            phone={requirement.advisor.phone}
            subtitle={t('requests.advisorSubtitle')}
            showTrustFooter={false}
          />
        ) : (
          <Caption className="rounded-field bg-brand-tint p-3 text-ink-secondary">{t('requests.advisorWaiting')}</Caption>
        )
      ) : null}

      {counts.length > 0 ? (
        <View className="flex-row flex-wrap gap-2">
          {counts.map((c) => (
            <Pressable
              key={c.key}
              accessibilityRole="button"
              // Saved places have no screen of their own yet — they are a count, not a link.
              disabled={c.key === 'shortlist'}
              onPress={() => onOpenCount(c.key)}
              className="rounded-pill border border-card-border px-3 py-1.5"
              style={({ pressed }) => (pressed ? { opacity: 0.7 } : undefined)}
            >
              <Caption className="font-semibold text-ink-secondary">{c.label}</Caption>
            </Pressable>
          ))}
        </View>
      ) : null}

      {open ? (
        <Button label={t('requests.cancel')} variant="secondary" loading={cancelling} onPress={onCancel} />
      ) : null}
    </View>
  );
}

export default function MyRequestsScreen() {
  const router = useRouter();
  const colors = useThemeColors();
  const { t } = useTranslation();
  const [requirements, setRequirements] = useState<Requirement[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  // Distinguishes a genuinely empty list from a failed fetch — without it a broken RPC
  // silently renders "No requests yet".
  const [error, setError] = useState(false);
  const [cancellingId, setCancellingId] = useState<string | null>(null);
  // Guards a double-tap on "Cancel request" while the confirm sheet is up.
  const cancellingRef = useRef(false);

  const load = useCallback(async (mode: 'initial' | 'refresh' = 'initial') => {
    if (mode === 'refresh') setRefreshing(true);
    try {
      setRequirements(sortRequirements(await fetchMyRequirements()));
      setError(false);
    } catch (err: unknown) {
      // `not_a_customer`: the account has no verified phone/email yet, so the server has no
      // customer record to hang requests on. That is "no requests", not a failed load.
      const code = err instanceof Object && 'message' in err ? String(err.message) : '';
      if (code === 'not_a_customer') {
        setRequirements([]);
        setError(false);
      } else {
        setError(true);
      }
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useFocusEffect(
    useCallback(() => {
      void load('initial');
    }, [load]),
  );

  const confirmCancel = (requirement: Requirement) => {
    Alert.alert(t('requests.cancelTitle'), t('requests.cancelBody'), [
      { text: t('requests.cancelKeep'), style: 'cancel' },
      {
        text: t('requests.cancelConfirm'),
        style: 'destructive',
        onPress: () => {
          if (cancellingRef.current) return;
          cancellingRef.current = true;
          setCancellingId(requirement.id);
          cancelMyRequirement(requirement.id)
            .catch((err: unknown) => {
              const code = err instanceof Object && 'message' in err ? String(err.message) : '';
              Alert.alert(
                t('requests.cancelFailed'),
                t(code === 'requirement_not_active' ? 'requests.closedAlready' : 'requests.cancelFailedBody'),
              );
            })
            // Reload either way: a success moved it to "cancelled"; a refusal means it was
            // already closed, and the list should now say so.
            .finally(() => {
              cancellingRef.current = false;
              setCancellingId(null);
              void load('refresh');
            });
        },
      },
    ]);
  };

  const openCount = (key: CountKey) => {
    if (key === 'showings') router.push('/appointments');
    else if (key === 'offers') router.push('/offers');
  };

  return (
    <SafeAreaView edges={['top']} className="flex-1 bg-neutral-bg">
      <ScreenHeader title={t('requests.title')} onBack={() => router.back()} />

      {loading ? (
        <View className="flex-1 items-center justify-center">
          <ActivityIndicator color={colors.brand.primary} />
        </View>
      ) : error && requirements.length === 0 ? (
        <EmptyState
          icon={CircleAlert}
          title={t('requests.loadFailedTitle')}
          description={t('requests.loadFailedBody')}
          action={{
            label: t('requests.tryAgain'),
            onPress: () => {
              setLoading(true);
              void load('initial');
            },
            leftIcon: <RotateCw size={17} color={colors.white} strokeWidth={2.4} />,
          }}
        />
      ) : requirements.length === 0 ? (
        <EmptyState icon={ClipboardList} title={t('requests.emptyTitle')} description={t('requests.emptyBody')} />
      ) : (
        <FlatList
          data={requirements}
          keyExtractor={(r) => r.id}
          contentContainerStyle={{ padding: 16, gap: 12 }}
          renderItem={({ item }) => (
            <RequirementCard
              requirement={item}
              cancelling={cancellingId === item.id}
              onCancel={() => confirmCancel(item)}
              onOpenCount={openCount}
            />
          )}
          refreshControl={
            <RefreshControl refreshing={refreshing} onRefresh={() => void load('refresh')} tintColor={colors.brand.primary} />
          }
        />
      )}
    </SafeAreaView>
  );
}
