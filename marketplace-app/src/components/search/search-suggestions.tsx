import { Image } from 'expo-image';
import { Building2, MapPin, Search, Sparkles } from 'lucide-react-native';
import { ActivityIndicator, Pressable, Text, View } from 'react-native';

import { Caption } from '@/components/ui/typography';
import { formatPriceCompact } from '@/lib/format';
import { resolveMediaUrl } from '@/lib/media-url';
import { highlightRanges } from '@/lib/search-query';
import { useTranslation } from '@/providers/locale-provider';
import type { Suggestion } from '@/services/api/search-repo';
import { useThemeColors } from '@/theme/use-theme-colors';

export interface SearchSuggestionsProps {
  text: string;
  suggestions: Suggestion[];
  loading: boolean;
  /** Search the words as typed. */
  onSearchText: () => void;
  /** A place or a whole search: its URL params, and the place's label for the filter chip. */
  onPick: (params: Record<string, string>, label?: string) => void;
  onOpenListing: (id: string) => void;
}

/** `label` with the letters that match `query` in bold (prefix match on normalized words, so "bole" lights "Bolé" and ሀ lights ሐ). */
function Highlighted({ label, query, className }: { label: string; query: string; className?: string }) {
  const ranges = highlightRanges(label, query);
  if (ranges.length === 0) return <Text className={className}>{label}</Text>;
  const parts: { text: string; bold: boolean }[] = [];
  let at = 0;
  for (const [start, end] of ranges) {
    if (start > at) parts.push({ text: label.slice(at, start), bold: false });
    parts.push({ text: label.slice(start, end), bold: true });
    at = end;
  }
  if (at < label.length) parts.push({ text: label.slice(at), bold: false });
  return (
    <Text className={className} numberOfLines={1}>
      {parts.map((p, i) => (
        <Text key={i} className={p.bold ? 'font-bold text-ink' : undefined}>
          {p.text}
        </Text>
      ))}
    </Text>
  );
}

function Row({ onPress, icon, children, label }: { onPress: () => void; icon: React.ReactNode; children: React.ReactNode; label: string }) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      onPress={onPress}
      className="flex-row items-center gap-3 px-4 py-2.5"
      style={({ pressed }) => (pressed ? { opacity: 0.7 } : undefined)}
    >
      <View className="h-9 w-9 items-center justify-center overflow-hidden rounded-xl bg-brand-tint">{icon}</View>
      <View className="flex-1">{children}</View>
    </Pressable>
  );
}

/**
 * The suggestions under the search box (flag `v2_smart_search`): the whole search the text reads as, the places it matches (sub-city,
 * city, neighborhood, with live counts and the name in the reader's language), and a few listings. Typed words are bold in each label.
 */
export function SearchSuggestions({ text, suggestions, loading, onSearchText, onPick, onOpenListing }: SearchSuggestionsProps) {
  const { t, locale } = useTranslation();
  const colors = useThemeColors();
  const name = (label: string, am: string | null) => (locale === 'am' && am ? am : label);

  const searches = suggestions.filter((s) => s.kind === 'search');
  const places = suggestions.filter((s) => s.kind === 'place');
  const listings = suggestions.filter((s) => s.kind === 'listing');

  return (
    <View className="mx-5 mt-1 overflow-hidden rounded-card border border-card-border bg-card-bg py-1" testID="search-suggestions">
      <Row
        label={t('search.suggest.searchFor', { text: text.trim() })}
        onPress={onSearchText}
        icon={<Search size={17} color={colors.brand.primary} strokeWidth={2} />}
      >
        <Text className="text-[15px] text-ink" numberOfLines={1}>
          {t('search.suggest.searchFor', { text: text.trim() })}
        </Text>
      </Row>

      {searches.map((s, i) =>
        s.kind === 'search' ? (
          <Row
            key={`s${i}`}
            label={t('search.suggest.searches')}
            onPress={() => onPick(s.params, s.place ? name(s.place.label, s.place.label_am) : undefined)}
            icon={<Sparkles size={17} color={colors.brand.primary} strokeWidth={2} />}
          >
            <Text className="text-[15px] font-semibold text-ink" numberOfLines={1}>
              {text.trim()}
            </Text>
            <Caption>
              {s.place ? name(s.place.label, s.place.label_am) : t('search.suggest.anywhere')} · {t('search.suggest.homes', { count: s.listings })}
            </Caption>
          </Row>
        ) : null,
      )}

      {places.length > 0 ? <Caption className="px-4 pb-1 pt-2 uppercase tracking-wide">{t('search.suggest.places')}</Caption> : null}
      {places.map((s, i) =>
        s.kind === 'place' ? (
          <Row
            key={`p${i}`}
            label={`${name(s.label, s.label_am)}, ${t(`search.place.${s.place}`)}`}
            onPress={() => onPick(s.params, name(s.label, s.label_am))}
            icon={<MapPin size={17} color={colors.brand.primary} strokeWidth={2} />}
          >
            <Highlighted label={name(s.label, s.label_am)} query={text} className="text-[15px] text-ink-secondary" />
            <Caption>
              {[t(`search.place.${s.place}`), s.parent].filter(Boolean).join(' · ')} · {t('search.suggest.homes', { count: s.listings })}
            </Caption>
          </Row>
        ) : null,
      )}

      {listings.length > 0 ? <Caption className="px-4 pb-1 pt-2 uppercase tracking-wide">{t('search.suggest.listings')}</Caption> : null}
      {listings.map((s) =>
        s.kind === 'listing' ? (
          <Row
            key={s.id}
            label={s.title}
            onPress={() => onOpenListing(s.id)}
            icon={
              s.image ? (
                <Image source={{ uri: resolveMediaUrl(s.image) ?? undefined }} style={{ width: 36, height: 36 }} contentFit="cover" />
              ) : (
                <Building2 size={17} color={colors.brand.primary} strokeWidth={2} />
              )
            }
          >
            <Highlighted label={s.title} query={text} className="text-[15px] text-ink-secondary" />
            <Caption>
              {[s.parent, formatPriceCompact(Number(s.price), s.purpose === 'sale' ? 'sale' : 'month')].filter(Boolean).join(' · ')}
            </Caption>
          </Row>
        ) : null,
      )}

      {loading && suggestions.length === 0 ? (
        <View className="flex-row items-center gap-2 px-4 py-3">
          <ActivityIndicator size="small" color={colors.brand.primary} />
          <Caption>{t('search.suggest.loading')}</Caption>
        </View>
      ) : null}
      {!loading && suggestions.length === 0 ? <Caption className="px-4 py-3">{t('search.suggest.none')}</Caption> : null}
    </View>
  );
}
