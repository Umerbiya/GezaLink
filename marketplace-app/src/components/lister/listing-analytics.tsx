import { useEffect, useState } from 'react';
import { ActivityIndicator, Pressable, Text, View } from 'react-native';

import { Body, Caption } from '@/components/ui/typography';
import { plansOpen } from '@/lib/app-flags';
import { chatErrorMessage } from '@/lib/chat-errors';
import { COUNTER_KEYS, benchmarkVerdict, contactsOf, trendMax } from '@/lib/contact';
import { useTranslation } from '@/providers/locale-provider';
import { useFlags } from '@/providers/remote-config-provider';
import { fetchListingAnalytics, type ListingAnalytics } from '@/services/api/contact-repo';
import { useThemeColors } from '@/theme/use-theme-colors';

/**
 * The lister's numbers for one listing (S5.4, spec `engagement.md` §6): shown in search, opened, saved, phone reveals, chats started, offers
 * and viewing requests, for the last 7 and 30 days and all time. Counts only, never who. A plan with analytics also gets a 30 or 90 day bar
 * trend of page views, the split by source and the comparison with the median of similar listings; anyone else gets a line pointing at the
 * plans. The numbers lag their events by up to an hour (the hourly rollup).
 */
export function ListingAnalyticsCard({ listingId, onSeePlans }: { listingId: string; onSeePlans: () => void }) {
  const { t } = useTranslation();
  const colors = useThemeColors();
  // No plan on sale, no prompt: `/pricing` answers 404 then.
  const plansOn = plansOpen(useFlags());
  const [days, setDays] = useState<30 | 90>(30);
  const [data, setData] = useState<ListingAnalytics | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    void (async () => {
      try {
        const d = await fetchListingAnalytics(listingId, days);
        if (alive) {
          setData(d);
          setError(null);
        }
      } catch (e) {
        if (alive) setError(chatErrorMessage(e, t) || t('analytics.error'));
      }
    })();
    return () => {
      alive = false;
    };
  }, [listingId, days, t]);

  if (error) {
    return (
      <View className="gap-1 rounded-card border border-card-border bg-card-bg p-4">
        <Body className="font-semibold">{t('analytics.title')}</Body>
        <Caption>{error}</Caption>
      </View>
    );
  }
  if (!data) {
    return (
      <View className="items-center rounded-card border border-card-border bg-card-bg p-6">
        <ActivityIndicator color={colors.brand.primary} />
      </View>
    );
  }

  const windows = [
    { key: 'd7', label: t('analytics.window.d7'), c: data.totals.d7 },
    { key: 'd30', label: t('analytics.window.d30'), c: data.totals.d30 },
    { key: 'lifetime', label: t('analytics.window.lifetime'), c: data.totals.lifetime },
  ] as const;
  const trend = data.trend;
  const maxViews = trend ? trendMax(trend.series, 'views') : 0;

  return (
    <View className="gap-4 rounded-card border border-card-border bg-card-bg p-4">
      <View className="gap-1">
        <Body className="font-semibold">{t('analytics.title')}</Body>
        <Caption>{t('analytics.note')}</Caption>
      </View>

      {COUNTER_KEYS.map((k) => (
        <View key={k} className="flex-row items-center justify-between gap-2">
          <Text className="flex-1 text-[13px] text-ink-muted">{t(`analytics.counter.${k}`)}</Text>
          {windows.map((w) => (
            <View key={w.key} className="w-16 items-end">
              <Text className="text-[14px] font-semibold text-ink" accessibilityLabel={`${w.label}: ${w.c[k]}`}>
                {w.c[k]}
              </Text>
            </View>
          ))}
        </View>
      ))}
      <View className="flex-row justify-end gap-2">
        {windows.map((w) => (
          <View key={w.key} className="w-16 items-end">
            <Text className="text-[10px] uppercase tracking-wider text-ink-muted">{w.label}</Text>
          </View>
        ))}
      </View>

      {trend ? (
        <View className="gap-3">
          <View className="flex-row items-center justify-between">
            <Body className="font-semibold">{t('analytics.trend.title', { days: trend.days })}</Body>
            <View className="flex-row gap-2">
              {([30, 90] as const).map((d) => (
                <Pressable
                  key={d}
                  accessibilityRole="button"
                  accessibilityState={{ selected: d === days }}
                  onPress={() => setDays(d)}
                  className={d === days ? 'rounded-full bg-brand-tint px-3 py-1' : 'rounded-full border border-card-border px-3 py-1'}
                >
                  <Text className="text-[12px] font-medium text-ink">{t('analytics.trend.range', { days: d })}</Text>
                </Pressable>
              ))}
            </View>
          </View>
          <View
            className="h-20 flex-row items-end gap-px"
            accessible
            accessibilityLabel={`${t('analytics.trend.views')}: ${trend.series.reduce((sum, p) => sum + p.views, 0)}`}
          >
            {trend.series.map((p) => (
              <View
                key={p.day}
                style={{ flex: 1, height: `${maxViews ? Math.max((p.views / maxViews) * 100, p.views ? 3 : 0) : 0}%`, backgroundColor: colors.brand.primary, borderTopLeftRadius: 1, borderTopRightRadius: 1 }}
              />
            ))}
          </View>

          <Body className="font-semibold">{t('analytics.sources.title')}</Body>
          {trend.sources.map((s) => (
            <View key={s.source} className="flex-row justify-between">
              <Text className="text-[13px] text-ink-muted">{t(`analytics.source.${s.source}`)}</Text>
              <Text className="text-[13px] text-ink">{`${s.views} / ${s.impressions}`}</Text>
            </View>
          ))}

          <Body className="font-semibold">{t('analytics.benchmark.title')}</Body>
          {trend.benchmark ? (
            <View className="gap-1">
              <Caption>{t('analytics.benchmark.note', { sample: trend.benchmark.sample, days: trend.days })}</Caption>
              {(['impressions', 'views', 'favorites', 'contacts'] as const).map((k) => (
                <View key={k} className="flex-row justify-between gap-2">
                  <Text className="flex-1 text-[13px] text-ink-muted">{k === 'contacts' ? t('analytics.metric.contacts') : t(`analytics.counter.${k}`)}</Text>
                  <Text className="text-[13px] text-ink">{`${trend.benchmark!.mine[k]} · ${trend.benchmark!.median[k]}`}</Text>
                  <Text className="w-16 text-right text-[13px] font-medium text-ink">
                    {t(`analytics.verdict.${benchmarkVerdict(trend.benchmark!.mine[k], trend.benchmark!.median[k])}`)}
                  </Text>
                </View>
              ))}
              <Caption>{`${t('analytics.benchmark.yours')} · ${t('analytics.benchmark.median')} (${contactsOf(data.totals.d30)})`}</Caption>
            </View>
          ) : (
            <Caption>{t('analytics.benchmark.none')}</Caption>
          )}
        </View>
      ) : plansOn ? (
        <Pressable accessibilityRole="button" onPress={onSeePlans} className="gap-1 rounded-card border border-dashed border-card-border p-3">
          <Body className="font-semibold">{t('analytics.upsell.title')}</Body>
          <Caption>{t('analytics.upsell.body')}</Caption>
          <Text className="text-[13px] font-semibold text-brand-primary">{t('analytics.upsell.cta')}</Text>
        </Pressable>
      ) : null}
    </View>
  );
}
